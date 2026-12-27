from __future__ import annotations

import logging
import re
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ValidationError

from dataforge.assets.claims import claim, is_claimed
from dataforge.assets.companions import media_group_paths
from dataforge.assets.constants import MEDIA_EXTENSIONS
from dataforge.assets.rename import RENAME_TEMP_PREFIX, check_rename_conflicts, rename_media_group
from dataforge.engine.messages import count_stats, plural_message
from dataforge.engine.outcome import NO_WARNING_OUTCOME_RULES
from dataforge.engine.runner import ProgressCallback, ShouldCancel
from dataforge.engine.scope import filter_media_list, list_folder_media, require_folder
from dataforge.platform.files.paths import is_plain_filename, resolve_path
from dataforge.platform.files.write import write_text_atomic

logger = logging.getLogger(__name__)

#: The plan, written before the first rename, so a restart can put every name back.
RENAME_JOURNAL_NAME = f"{RENAME_TEMP_PREFIX}journal.json"
MAX_RENAME_JOURNAL_BYTES = 16 * 1024 * 1024

#: (original, temporary, target) media paths of one file.
type RenameEntry = tuple[Path, Path, Path]


class _RenameJournal(BaseModel):
    #: 1 while names only move between original and temporary, 2 once targets are taken.
    phase: Literal[1, 2]
    entries: list[tuple[str, str, str]]


def _validated_journal_path(folder: Path, root: Path, name: str) -> Path:
    if not is_plain_filename(name):
        raise ValueError(f"Invalid file name in rename journal: {name!r}")
    candidate = folder / name
    if candidate.is_symlink():
        raise ValueError(f"Rename journal cannot target a symlink: {name!r}")
    if candidate.resolve(strict=False).parent != root:
        raise ValueError(f"Rename journal path escapes folder: {name!r}")
    return candidate


def _write_journal(folder: Path, entries: list[RenameEntry], phase: Literal[1, 2]) -> None:
    names = [(original.name, temp.name, target.name) for original, temp, target in entries]
    journal = _RenameJournal(phase=phase, entries=names)
    write_text_atomic(folder / RENAME_JOURNAL_NAME, journal.model_dump_json(indent=2))


def _close_journal(folder: Path, entries: list[RenameEntry], *, complete: bool = True) -> None:
    """Kept while a temporary name or partial phase-2 rollback remains."""
    if complete and not any(temp.exists() for _original, temp, _target in entries):
        (folder / RENAME_JOURNAL_NAME).unlink(missing_ok=True)


def restore_interrupted_rename(folder: Path) -> None:
    """Put back every name a rename moved before the server died; nothing without a journal."""
    path = folder / RENAME_JOURNAL_NAME
    if path.is_symlink():
        raise ValueError(f"Cannot read {path.name}: rename journal cannot be a symlink")
    try:
        if path.stat().st_size > MAX_RENAME_JOURNAL_BYTES:
            raise ValueError(f"Cannot read {path.name}: rename journal is too large")
        journal = _RenameJournal.model_validate_json(path.read_bytes())
    except FileNotFoundError:
        return
    except (OSError, ValidationError) as exc:
        raise ValueError(f"Cannot read {path.name} to undo an interrupted rename: {exc}") from exc

    root = folder.resolve()
    entries = [
        (
            _validated_journal_path(folder, root, original),
            _validated_journal_path(folder, root, temp),
            _validated_journal_path(folder, root, target),
        )
        for original, temp, target in journal.entries
    ]
    with claim([path for entry in entries for path in entry], "rename"):
        logger.warning("Restoring the names an interrupted rename in %s changed", folder)
        phase2_undone = True if journal.phase == 1 else _undo_second_pass(folder, entries)
        if phase2_undone:
            _rollback_temp_entries(entries)
        _close_journal(folder, entries, complete=phase2_undone)


_INVALID_STEM_PATTERN = re.compile(r'[<>:"/\\|?*\x00-\x1f]')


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
    folder: Path, media_files: list[Path], stem: str, start_number: int
) -> None:
    if not media_files:
        return
    padding = sequence_padding(len(media_files), start_number)

    moving_sources: set[Path] = set()
    for media_path in media_files:
        if is_claimed(media_path):
            raise ValueError(
                f'Cannot rename files: "{media_path.name}" is being changed. '
                "Try again when it finishes."
            )
        for related in media_group_paths(media_path):
            moving_sources.add(resolve_path(related))

    for index, media_path in enumerate(media_files, start=start_number):
        target_media = folder / build_target_name(stem, index, padding, media_path.suffix.lower())
        check_rename_conflicts(media_path, target_media, moving_sources)


def validate_rename_media_folder(
    folder: Path,
    *,
    stem: str,
    start_number: int = 1,
    selected_paths: list[Path] | None = None,
) -> None:
    require_folder(folder)

    restore_interrupted_rename(folder)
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
    _validate_target_names(folder, media_files, normalized_stem, normalized_start)


def _progress_files(step: int, total: int) -> int:
    # step runs 1..2N; the UI counts files, not passes.
    return min(total, (step + 1) // 2)


def _rollback_temp_entries(temp_entries: list[RenameEntry]) -> None:
    for original_media, temp_media, _target_media in reversed(temp_entries):
        if not temp_media.exists():
            continue
        try:
            rename_media_group(temp_media, original_media)
        except OSError:
            logger.exception("Failed to restore %s; it is left as %s", original_media, temp_media)


def _undo_second_pass(folder: Path, temp_entries: list[RenameEntry]) -> bool:
    """Every target back to its temporary name, then the journal says so."""
    # Only a target that took its temporary name's place: no original is back yet.
    for original_media, temp_media, target_media in reversed(temp_entries):
        if temp_media.exists() or not target_media.exists():
            continue
        try:
            rename_media_group(target_media, temp_media)
        except OSError:
            logger.exception("Failed to restore %s; it is left as %s", original_media, target_media)
    undone = all(temp.exists() for _original, temp, _target in temp_entries)
    if undone:
        _write_journal(folder, temp_entries, phase=1)
    return undone


def _rollback_after_phase2_failure(folder: Path, temp_entries: list[RenameEntry]) -> bool:
    undone = _undo_second_pass(folder, temp_entries)
    if undone:
        _rollback_temp_entries(temp_entries)
    return undone


def run_rename_media_job(
    folder: Path,
    *,
    stem: str,
    start_number: int = 1,
    on_progress: ProgressCallback | None = None,
    should_cancel: ShouldCancel | None = None,
    selected_paths: list[Path] | None = None,
) -> dict[str, object]:
    normalized_stem = normalize_name_stem(stem)
    normalized_start = normalize_start_number(start_number)
    validate_rename_media_folder(
        folder,
        stem=normalized_stem,
        start_number=normalized_start,
        selected_paths=selected_paths,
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
    claimed = [path for source, target in plan for path in (*media_group_paths(source), target)]
    planned: list[RenameEntry] = [
        (source, source.with_name(f"{RENAME_TEMP_PREFIX}{index}{source.suffix.lower()}"), target)
        for index, (source, target) in enumerate(plan, start=1)
    ]
    with claim(claimed, "rename"):
        _write_journal(folder, planned, phase=1)
        journal_complete = [True]
        try:
            return _rename_planned(
                folder,
                planned,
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
            _rollback_temp_entries(temp_entries)
            break

        try:
            rename_media_group(source_media, temp_media)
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
            _rollback_temp_entries(temp_entries)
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
            journal_complete[0] = _rollback_after_phase2_failure(folder, temp_entries)
            break

        result: dict[str, object] = {
            "path": str(target_media),
            "name": target_media.name,
            "status": "success",
        }

        try:
            rename_media_group(temp_media, target_media)
            stats["success"] += 1
        except OSError as exc:
            stats["rename_error"] += 1
            result["status"] = "rename_error"
            result["message"] = str(exc)
            result["path"] = str(original_media)
            result["name"] = original_media.name
            file_results.append(result)
            journal_complete[0] = _rollback_after_phase2_failure(folder, temp_entries)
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
