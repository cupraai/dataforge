"""Sequential two-pass batch rename operation and in-folder journal integration."""

from __future__ import annotations

import logging
import re
from pathlib import Path
from typing import Literal

from dataforge.assets.changes import Changes
from dataforge.assets.constants import MEDIA_EXTENSIONS
from dataforge.assets.rename_journal import (
    MAX_RENAME_JOURNAL_BYTES,
    RENAME_JOURNAL_NAME,
    RENAME_TEMP_PREFIX,
    RenameChangeRecorder,
    RenameEntry,
    check_rename_conflicts,
    close_rename_journal,
    rename_media_group,
    rollback_after_phase2_failure,
    rollback_temp_entries,
    undo_second_pass,
    write_rename_journal,
)
from dataforge.assets.rename_journal import (
    restore_interrupted_rename as _restore_interrupted_rename,
)
from dataforge.engine.messages import count_stats, plural_message
from dataforge.engine.model import stored_int
from dataforge.engine.operation import (
    Operation,
    PlanContext,
    PlanOutcome,
    RunContext,
    RunResult,
    RunStats,
    Scope,
    SettingsMemory,
    Verdict,
    build_plan,
)
from dataforge.engine.outcome import NO_WARNING_OUTCOME_RULES, finished_cleanly
from dataforge.engine.runner import ProgressCallback, ShouldCancel
from dataforge.engine.scope import filter_media_list, list_folder_media, require_folder
from dataforge.engine.wire import OperationPlan
from dataforge.library.operation_settings import SETTINGS_STORES
from dataforge.library.wire import BatchRenameJobSettings
from dataforge.platform.db import Database
from dataforge.platform.files.paths import resolve_path

logger = logging.getLogger(__name__)

_RENAME_OUTCOMES: tuple[PlanOutcome, ...] = (
    PlanOutcome(key="write", tone="run", label="Rename", active=True),
)

_INVALID_STEM_PATTERN = re.compile(r'[<>:"/\\|?*\x00-\x1f]')


def _write_journal(folder: Path, entries: list[RenameEntry], phase: Literal[1, 2]) -> None:
    write_rename_journal(folder, entries, phase)


def _close_journal(folder: Path, entries: list[RenameEntry], *, complete: bool = True) -> None:
    close_rename_journal(folder, entries, complete=complete)


def _group_renamer(changes: Changes):
    def rename_one(
        source: Path,
        target: Path,
        *,
        change: RenameChangeRecorder | None = None,
        repoint: bool = True,
        repoint_from: Path | None = None,
    ) -> None:
        rename_media_group(
            source,
            target,
            companions=changes.companions,
            db=changes.db,
            change=change,
            repoint=repoint,
            repoint_from=repoint_from,
        )

    return rename_one


def restore_interrupted_rename(folder: Path, *, changes: Changes) -> None:
    """Put back every name a rename moved before the server died; nothing without a journal."""
    _restore_interrupted_rename(
        folder,
        rename_group=_group_renamer(changes),
        log=logger,
        claims=changes.claims,
    )


def normalize_name_stem(stem: str) -> str:
    trimmed = (stem or "").strip()
    if not trimmed:
        raise ValueError("Name stem cannot be empty")
    if _INVALID_STEM_PATTERN.search(trimmed):
        raise ValueError("Name stem contains invalid characters")
    if trimmed in {".", ".."}:
        raise ValueError("Name stem is not valid")
    return trimmed


def normalize_start_number(start_number: object) -> int:
    # Stored JSON, so anything can turn up here.
    if isinstance(start_number, bool) or not isinstance(start_number, int | float | str):
        raise ValueError("Start number must be a whole number")
    try:
        value = int(start_number)
    except ValueError as exc:
        raise ValueError("Start number must be a whole number") from exc
    if value < 0:
        raise ValueError("Start number cannot be negative")
    return value


def sequence_padding(count: int, start_number: int = 1) -> int:
    """Never fewer than three digits."""
    highest = max(start_number + count - 1, start_number)
    return max(3, len(str(highest)))


def build_target_name(stem: str, index: int, padding: int, suffix: str) -> str:
    return f"{stem}_{index:0{padding}d}{suffix}"


def list_rename_media(folder: Path) -> list[Path]:
    media = list_folder_media(folder, MEDIA_EXTENSIONS, order="mtime")
    return [path for path in media if not path.name.startswith(RENAME_TEMP_PREFIX)]


def _validate_target_names(
    folder: Path,
    media_files: list[Path],
    stem: str,
    start_number: int,
    *,
    changes: Changes,
) -> None:
    if not media_files:
        return
    padding = sequence_padding(len(media_files), start_number)

    moving_sources: set[Path] = set()
    for media_path in media_files:
        if changes.claims.is_claimed(media_path):
            raise ValueError(
                f'Cannot rename files: "{media_path.name}" is being changed. '
                "Try again when it finishes."
            )
        for related in changes.companions.media_group_paths(media_path):
            moving_sources.add(resolve_path(related))

    for index, media_path in enumerate(media_files, start=start_number):
        target_media = folder / build_target_name(stem, index, padding, media_path.suffix.lower())
        check_rename_conflicts(
            media_path, target_media, moving_sources, companions=changes.companions
        )


def validate_rename_media_folder(
    folder: Path,
    *,
    stem: str,
    start_number: int = 1,
    selected_paths: list[Path] | None = None,
    changes: Changes,
) -> None:
    require_folder(folder)

    restore_interrupted_rename(folder, changes=changes)
    # Its original name is lost, and this run's temporary names would land on it.
    leftover = next((p for p in folder.iterdir() if p.name.startswith(RENAME_TEMP_PREFIX)), None)
    if leftover is not None:
        raise ValueError(
            f'Cannot rename files: "{leftover.name}" is left over from an interrupted rename. '
            "Rename or remove it first."
        )

    media_files = list_rename_media(folder)
    media_files = filter_media_list(media_files, selected_paths)
    if not media_files:
        raise ValueError("No supported images or videos found in folder")

    normalized_stem = normalize_name_stem(stem)
    normalized_start = normalize_start_number(start_number)
    _validate_target_names(folder, media_files, normalized_stem, normalized_start, changes=changes)


def _progress_files(step: int, total: int) -> int:
    # step runs 1..2N; the UI counts files, not passes.
    return min(total, (step + 1) // 2)


def _rollback_temp_entries(temp_entries: list[RenameEntry], changes: Changes) -> None:
    rollback_temp_entries(temp_entries, rename_group=_group_renamer(changes), log=logger)


def _undo_second_pass(folder: Path, temp_entries: list[RenameEntry], changes: Changes) -> bool:
    return undo_second_pass(folder, temp_entries, rename_group=_group_renamer(changes), log=logger)


def _rollback_after_phase2_failure(
    folder: Path, temp_entries: list[RenameEntry], changes: Changes
) -> bool:
    return rollback_after_phase2_failure(
        folder, temp_entries, rename_group=_group_renamer(changes), log=logger
    )


def run_rename_media_job(
    folder: Path,
    *,
    stem: str,
    start_number: int = 1,
    on_progress: ProgressCallback | None = None,
    should_cancel: ShouldCancel | None = None,
    selected_paths: list[Path] | None = None,
    changes: Changes,
) -> dict[str, object]:
    normalized_stem = normalize_name_stem(stem)
    normalized_start = normalize_start_number(start_number)
    validate_rename_media_folder(
        folder,
        stem=normalized_stem,
        start_number=normalized_start,
        selected_paths=selected_paths,
        changes=changes,
    )

    media_files = filter_media_list(list_rename_media(folder), selected_paths)
    total = len(media_files)
    padding = sequence_padding(total, normalized_start)
    stats: dict[str, int] = {
        "total": total,
        "success": 0,
        "rename_error": 0,
        "cancelled": 0,
    }
    plan = [
        (
            media_path,
            folder / build_target_name(normalized_stem, index, padding, media_path.suffix.lower()),
        )
        for index, media_path in enumerate(media_files, start=normalized_start)
    ]

    # Held for both passes so nothing writes under a name about to change.
    claimed = [
        path
        for source, target in plan
        for path in (*changes.companions.media_group_paths(source), target)
    ]
    planned: list[RenameEntry] = [
        (source, source.with_name(f"{RENAME_TEMP_PREFIX}{index}{source.suffix.lower()}"), target)
        for index, (source, target) in enumerate(plan, start=1)
    ]
    # Register folder/volume in Changes so startup recovery sweeps the rename journal and temps.
    with changes.begin(claimed, "rename", direction="undo"):
        _write_journal(folder, planned, phase=1)
        journal_complete = [True]
        try:
            return _rename_planned(
                folder,
                planned,
                changes=changes,
                stats=stats,
                on_progress=on_progress,
                should_cancel=should_cancel,
                journal_complete=journal_complete,
            )
        finally:
            _close_journal(folder, planned, complete=journal_complete[0])


def _rename_planned(
    folder: Path,
    planned: list[RenameEntry],
    *,
    changes: Changes,
    stats: dict[str, int],
    on_progress: ProgressCallback | None,
    should_cancel: ShouldCancel | None,
    journal_complete: list[bool],
) -> dict[str, object]:
    """Every source to a temporary name, then to its target."""
    total = len(planned)
    file_results: list[dict[str, object]] = []
    temp_entries: list[RenameEntry] = []

    for index, (source_media, temp_media, target_media) in enumerate(planned, start=1):
        if should_cancel and should_cancel():
            stats["cancelled"] = total - index + 1
            _rollback_temp_entries(temp_entries, changes)
            break

        try:
            rename_media_group(
                source_media, temp_media, companions=changes.companions, db=changes.db
            )
        except OSError as exc:
            stats["rename_error"] += 1
            file_results.append(
                {
                    "path": str(source_media),
                    "name": source_media.name,
                    "status": "rename_error",
                    "message": str(exc),
                }
            )
            _rollback_temp_entries(temp_entries, changes)
            return {
                "folder": str(folder),
                "total": total,
                "processed": stats["rename_error"],
                "stats": stats,
                "results": file_results,
            }

        temp_entries.append((source_media, temp_media, target_media))
        if on_progress:
            on_progress(
                str(source_media),
                source_media.name,
                _progress_files(index, total),
                total,
                dict(stats),
            )

    if stats["cancelled"] or not temp_entries:
        processed = len(temp_entries) if stats["cancelled"] else 0
        return {
            "folder": str(folder),
            "total": total,
            "processed": processed,
            "stats": stats,
            "results": file_results,
        }

    _write_journal(folder, temp_entries, phase=2)
    for index, (original_media, temp_media, target_media) in enumerate(temp_entries, start=1):
        if should_cancel and should_cancel():
            stats["cancelled"] = total - index + 1
            journal_complete[0] = _rollback_after_phase2_failure(folder, temp_entries, changes)
            break

        result: dict[str, object] = {
            "path": str(target_media),
            "name": target_media.name,
            "status": "success",
        }

        try:
            rename_media_group(
                temp_media, target_media, companions=changes.companions, db=changes.db
            )
            stats["success"] += 1
        except OSError as exc:
            stats["rename_error"] += 1
            result["status"] = "rename_error"
            result["message"] = str(exc)
            result["path"] = str(original_media)
            result["name"] = original_media.name
            file_results.append(result)
            journal_complete[0] = _rollback_after_phase2_failure(folder, temp_entries, changes)
            if on_progress:
                on_progress(
                    str(temp_media),
                    temp_media.name,
                    _progress_files(total + index, total),
                    total,
                    dict(stats),
                )
            return {
                "folder": str(folder),
                "total": total,
                "processed": stats["success"] + stats["rename_error"],
                "stats": stats,
                "results": file_results,
            }

        file_results.append(result)
        if on_progress:
            on_progress(
                str(target_media),
                target_media.name,
                _progress_files(total + index, total),
                total,
                dict(stats),
            )

    processed = stats["success"] + stats["rename_error"]
    return {
        "folder": str(folder),
        "total": total,
        "processed": processed,
        "stats": stats,
        "results": file_results,
    }


def rename_media_error_message(stats: dict[str, int]) -> str | None:
    rename_errors = count_stats(stats, "rename_error")
    if rename_errors == 0:
        return None
    return plural_message(
        rename_errors,
        "Failed to rename 1 file. "
        "A target filename may already exist (including sidecar), "
        "or the file could not be moved due to permissions or other OS error.",
        "Failed to rename {n} files. "
        "Some target filenames may already exist (including sidecars), "
        "or files could not be moved due to permissions or other OS error.",
    )


OUTCOME_RULES = NO_WARNING_OUTCOME_RULES


def _batch_rename_problem(settings: BatchRenameJobSettings) -> str | None:
    stem = (settings.stem or "").strip()
    if not stem:
        return "Enter a name stem."
    if stem in {".", ".."} or _INVALID_STEM_PATTERN.search(stem):
        return 'A name cannot contain < > : " / \\ | ? *'
    start = settings.start_number
    if isinstance(start, bool) or not isinstance(start, int) or start < 0:
        return "Start number must be 0 or higher."
    return None


def plan_batch_rename(
    ctx: PlanContext, scope: Scope, settings: BatchRenameJobSettings
) -> OperationPlan:
    """Classify scoped files without writing or touching disk."""
    problem = _batch_rename_problem(settings)
    items = ctx.folder_view.files(scope)
    return build_plan(items, _RENAME_OUTCOMES, lambda _item: "write", problem=problem)


def prepare_batch_rename(ctx: RunContext, scope: Scope, settings: BatchRenameJobSettings) -> None:
    assert ctx.changes is not None
    validate_rename_media_folder(
        scope.folder,
        stem=settings.stem,
        start_number=settings.start_number,
        selected_paths=scope.files,
        changes=ctx.changes,
    )


def _run_batch_rename_operation(
    ctx: RunContext,
    scope: Scope,
    settings: BatchRenameJobSettings,
    _prepared: object,
) -> RunResult:
    assert ctx.changes is not None
    raw = run_rename_media_job(
        scope.folder,
        stem=settings.stem,
        start_number=settings.start_number,
        on_progress=ctx.on_progress,
        should_cancel=ctx.should_cancel,
        selected_paths=scope.files,
        changes=ctx.changes,
    )
    raw_stats = raw.get("stats")
    raw_results = raw.get("results")
    return RunResult(
        total=stored_int(raw, "total"),
        processed=stored_int(raw, "processed"),
        stats=dict(raw_stats) if isinstance(raw_stats, dict) else {},
        results=list(raw_results) if isinstance(raw_results, list) else [],
    )


def verdict_batch_rename(stats: RunStats, _generates: bool) -> Verdict:
    error = rename_media_error_message(stats)
    if error is not None:
        return Verdict(status="failed", error=error, lets_next_start=False)
    clean = finished_cleanly(
        "batch_rename", "completed", stats, rules={"batch_rename": OUTCOME_RULES}
    )
    return Verdict(status="completed", lets_next_start=clean)


def _save_batch_rename_memory(
    db: Database, folder_key: str, settings: BatchRenameJobSettings
) -> None:
    SETTINGS_STORES["batch_rename"].save(db, folder_key, settings)


BATCH_RENAME_MEMORY: SettingsMemory[BatchRenameJobSettings] = SettingsMemory(
    response=BatchRenameJobSettings,
    load=lambda db, folder_key: SETTINGS_STORES["batch_rename"].get(db, folder_key),
    save=_save_batch_rename_memory,
    folder_keys=lambda db: SETTINGS_STORES["batch_rename"].folder_keys(db),
    forget_folders=lambda db: SETTINGS_STORES["batch_rename"].forget_folders(db),
)


BATCH_RENAME_OPERATION: Operation[BatchRenameJobSettings] = Operation(
    id="batch_rename",
    label="Rename",
    settings=BatchRenameJobSettings,
    plan=plan_batch_rename,
    prepare=prepare_batch_rename,
    run=_run_batch_rename_operation,
    verdict=verdict_batch_rename,
    memory=BATCH_RENAME_MEMORY,
    step_settings=BatchRenameJobSettings,
    step_last=True,
    undo_kind="irreversible",
    outcome_rules=OUTCOME_RULES,
    thread_prefix="rename-media",
)

__all__ = [
    "BATCH_RENAME_MEMORY",
    "BATCH_RENAME_OPERATION",
    "MAX_RENAME_JOURNAL_BYTES",
    "OUTCOME_RULES",
    "RENAME_JOURNAL_NAME",
    "RENAME_TEMP_PREFIX",
    "build_target_name",
    "list_rename_media",
    "normalize_name_stem",
    "normalize_start_number",
    "plan_batch_rename",
    "prepare_batch_rename",
    "rename_media_error_message",
    "restore_interrupted_rename",
    "run_rename_media_job",
    "sequence_padding",
    "validate_rename_media_folder",
    "verdict_batch_rename",
]
