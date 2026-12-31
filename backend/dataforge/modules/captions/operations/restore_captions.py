"""Restore captions from ``.backup/`` over the folder's current caption sidecars."""

from __future__ import annotations

import os
from pathlib import Path
from typing import cast

from dataforge.assets.changes import Changes
from dataforge.assets.claims import MediaBusyError
from dataforge.assets.constants import (
    CAPTION_BACKUP_DIR_NAME,
    CAPTION_SIDECAR_EXTENSIONS,
    MEDIA_EXTENSIONS,
    NON_CAPTION_JSON_SUFFIXES,
)
from dataforge.assets.wire import MediaType
from dataforge.engine.messages import count_stats, plural_message
from dataforge.engine.operation import (
    FolderFile,
    FolderView,
    Operation,
    PlanContext,
    PlanOutcome,
    RunContext,
    RunResult,
    Scope,
    build_plan,
)
from dataforge.engine.outcome import OutcomeRules
from dataforge.engine.runner import FileOutcome, ProgressCallback, ShouldCancel, run_media_job
from dataforge.engine.scope import list_folder_media, require_folder
from dataforge.engine.wire import OperationPlan
from dataforge.modules.captions.backup_dir import (
    caption_backup_dir,
    has_caption_backup,
    list_backup_sidecars,
)
from dataforge.modules.captions.batch import (
    caption_result,
    caption_undo_journal,
    caption_verdict,
)
from dataforge.modules.captions.files import (
    MAX_CAPTION_FILE_BYTES,
    NO_CAPTION_FILE,
    CaptionConflictError,
    CaptionJournal,
    CaptionRead,
    backup_caption_path,
    build_caption_response,
    caption_extension,
    caption_from_sidecar,
    caption_path_for,
    put_back_caption_bytes,
    read_caption_file,
    read_folder_captions,
    stem_key_for_name,
)
from dataforge.modules.captions.undo import undo_caption_writes
from dataforge.modules.captions.wire import (
    CaptionBackupCompareEntry,
    CaptionBackupCompareResponse,
    CaptionBackupDiffResponse,
    CaptionBackupEntryKind,
    RestoreCaptionsJobSettings,
)
from dataforge.platform.errors import NotFoundError
from dataforge.platform.time_format import optional_iso_timestamp

_NON_MEDIA_TYPES = frozenset({"audio", "model"})
_UNREADABLE_BACKUP = CaptionRead("unreadable", None, None, "access")

_RESTORE_OUTCOMES: tuple[PlanOutcome, ...] = (
    PlanOutcome(key="write", tone="run", label="Restore", active=True),
    PlanOutcome(key="keep", tone="dim", label="Same as the backup"),
    PlanOutcome(key="skip", tone="dim", label="Not in the backup"),
)


def _media_index(folder: Path) -> dict[str, Path]:
    """Stem-to-media map matching extensions case-insensitively."""
    index: dict[str, Path] = {}
    for media in list_folder_media(folder, MEDIA_EXTENSIONS, order="mtime"):
        index.setdefault(os.path.normcase(media.stem), media)
    return index


def _media_for(folder: Path, sidecar: Path, index: dict[str, Path] | None = None) -> Path | None:
    """``None`` once the media is gone."""
    lookup = _media_index(folder) if index is None else index
    return lookup.get(os.path.normcase(sidecar.stem))


def _select_backup_sidecars(
    folder: Path,
    selected_paths: list[Path] | None,
    media_by_stem: dict[str, Path] | None = None,
) -> list[Path]:
    sidecars = list_backup_sidecars(folder)
    if selected_paths is not None:
        selected_stems = {os.path.normcase(path.stem) for path in selected_paths}
        sidecars = [
            sidecar for sidecar in sidecars if os.path.normcase(sidecar.stem) in selected_stems
        ]
        if not sidecars:
            raise ValueError("No backed up captions found for the selection")

    if media_by_stem is not None:
        rank = {stem: index for index, stem in enumerate(media_by_stem)}
        tail = len(rank)
        sidecars.sort(key=lambda sidecar: rank.get(os.path.normcase(sidecar.stem), tail))
    return sidecars


def validate_restore_captions_folder(folder: Path) -> None:
    require_folder(folder)

    if not has_caption_backup(folder):
        raise ValueError(f"No caption backup found in {CAPTION_BACKUP_DIR_NAME}")


def _media_version(media: Path) -> str | None:
    """Changes with the file, so a thumbnail URL never goes stale."""
    try:
        stat = media.stat()
    except OSError:
        return None
    return f"{stat.st_mtime_ns}-{stat.st_size}"


def _read_backup_entry_with_mtime(entry: os.DirEntry[str]) -> tuple[CaptionRead, float | None]:
    try:
        stat = entry.stat()
    except OSError:
        return _UNREADABLE_BACKUP, None
    return caption_from_sidecar(entry.path, stat.st_mtime_ns, stat.st_size), stat.st_mtime


def _classify_backup_diff(
    current_read: CaptionRead, backup_read: CaptionRead
) -> tuple[CaptionBackupEntryKind | None, str | None, bool]:
    """Return ``(kind, error, can_restore)``; ``kind is None`` means unchanged."""
    if backup_read.status == "unreadable":
        return "unreadable", "Could not read the backed up caption", False
    if current_read.status == "unreadable":
        return "unreadable", "Could not read the current caption", True
    if (current_read.text or "") == (backup_read.text or ""):
        return None, None, True
    if current_read.text is None:
        return "missing", None, True
    return "changed", None, True


def compare_caption_backups(
    folder_view: FolderView,
    scope: Scope,
    *,
    query: str = "",
) -> CaptionBackupCompareResponse:
    """Compare scoped media against ``.backup/`` using cached reads, returning metadata rows."""
    validate_restore_captions_folder(scope.folder)

    folder_items = folder_view.files(scope)
    backup_by_stem, sidecar_stems = _scan_backup_entries(scope.folder)
    if not backup_by_stem:
        raise ValueError(f"No caption backup found in {CAPTION_BACKUP_DIR_NAME}")

    primary_by_stem: dict[str, FolderFile] = {}
    for item in folder_items:
        if item.media_type in _NON_MEDIA_TYPES:
            continue
        primary_by_stem.setdefault(stem_key_for_name(item.name), item)

    matched_stems = backup_by_stem.keys() & primary_by_stem.keys()
    current_reads = read_folder_captions(scope.folder, matched_stems, normalized=True)

    changed = 0
    missing = 0
    unreadable = 0
    unchanged = 0
    orphaned = (
        0
        if scope.files is not None
        else sum(1 for stem_key in sidecar_stems if stem_key not in primary_by_stem)
    )
    newest_mtime: float | None = None
    needle = query.strip().lower()
    entries: list[CaptionBackupCompareEntry] = []

    if scope.files is None:
        for stem_entries in backup_by_stem.values():
            for entry in stem_entries.values():
                try:
                    mtime = entry.stat().st_mtime
                except OSError:
                    continue
                if newest_mtime is None or mtime > newest_mtime:
                    newest_mtime = mtime

    for stem_key, item in primary_by_stem.items():
        stem_entries = backup_by_stem.get(stem_key)
        if stem_entries is None:
            continue
        chosen = _choose_backup_entry(stem_entries, item.path)
        backup_read, mtime = _read_backup_entry_with_mtime(chosen)
        if (
            scope.files is not None
            and mtime is not None
            and (newest_mtime is None or mtime > newest_mtime)
        ):
            newest_mtime = mtime

        current_read = current_reads.get(stem_key, NO_CAPTION_FILE)
        kind, error, can_restore = _classify_backup_diff(current_read, backup_read)
        if kind is None:
            unchanged += 1
            continue
        if kind == "missing":
            missing += 1
        elif kind == "unreadable":
            unreadable += 1
        else:
            changed += 1

        if needle:
            matches_name = needle in item.name.lower()
            matches_current = current_read.text is not None and needle in current_read.text.lower()
            matches_backup = backup_read.text is not None and needle in backup_read.text.lower()
            if not (matches_name or matches_current or matches_backup):
                continue

        entries.append(
            CaptionBackupCompareEntry(
                name=item.name,
                path=str(item.path),
                kind=kind,
                media_type=cast(MediaType, item.media_type),
                version=f"{item.mtime_ns}-{item.size}",
                error=error,
                can_restore=can_restore,
            )
        )

    total = changed + missing + unreadable + unchanged + orphaned
    return CaptionBackupCompareResponse(
        total=total,
        changed=changed,
        missing=missing,
        unreadable=unreadable,
        unchanged=unchanged,
        orphaned=orphaned,
        updated_at=optional_iso_timestamp(newest_mtime),
        items=entries,
    )


def read_caption_backup_diff(media_path: Path) -> CaptionBackupDiffResponse:
    """Read current and backed-up captions for one media file for full diff inspection."""
    backup_path = backup_caption_path(media_path)
    if backup_path is None:
        raise NotFoundError(f"No backed up caption found for {media_path.name}")

    try:
        backup_mtime: float | None = backup_path.stat().st_mtime
    except OSError:
        backup_mtime = None

    backup_read = read_caption_file(backup_path)
    current_path = caption_path_for(media_path)
    current_read = read_caption_file(current_path)
    _kind, error, can_restore = _classify_backup_diff(current_read, backup_read)

    return CaptionBackupDiffResponse(
        name=media_path.name,
        path=str(media_path),
        version=_media_version(media_path),
        current=current_read.text if current_read.status != "unreadable" else None,
        backup=None if backup_read.status == "unreadable" else (backup_read.text or ""),
        current_extension=caption_extension(current_path)
        if current_read.status != "none"
        else None,
        backup_extension=caption_extension(backup_path),
        revision=current_read.revision,
        backup_updated_at=optional_iso_timestamp(backup_mtime),
        error=error,
        can_restore=can_restore,
    )


def restore_single_caption_from_backup(
    media_path: Path,
    *,
    base_revision: str | None,
    changes: Changes,
) -> dict[str, object]:
    """Restore one media file's caption from ``.backup/``, guarding against concurrent edits."""
    backup_path = backup_caption_path(media_path)
    if backup_path is None:
        raise NotFoundError(f"No backed up caption found for {media_path.name}")

    try:
        if backup_path.stat().st_size > MAX_CAPTION_FILE_BYTES:
            raise ValueError("Could not read the backed up caption")
        backup_bytes = backup_path.read_bytes()
    except OSError as exc:
        raise PermissionError(
            f"{backup_path.name} could not be read, so it was not restored"
        ) from exc

    try:
        backup_bytes.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise ValueError("Could not read the backed up caption") from exc

    backup_dir = caption_backup_dir(media_path.parent)
    remove_shadowing = (
        backup_path.suffix.lower() == ".json"
        and not (backup_dir / f"{media_path.stem}{CAPTION_SIDECAR_EXTENSIONS[0]}").is_file()
    )
    put_back_caption_bytes(
        media_path,
        media_path.parent / backup_path.name,
        backup_bytes,
        remove_shadowing=remove_shadowing,
        expected_revision=base_revision,
        changes=changes,
    )
    return build_caption_response(media_path)


def run_restore_captions_job(
    folder: Path,
    *,
    on_progress: ProgressCallback | None = None,
    should_cancel: ShouldCancel | None = None,
    selected_paths: list[Path] | None = None,
    journal: CaptionJournal | None = None,
    changes: Changes,
) -> dict[str, object]:
    validate_restore_captions_folder(folder)

    media_by_stem = _media_index(folder)
    sidecars = _select_backup_sidecars(folder, selected_paths, media_by_stem)
    backup_dir = caption_backup_dir(folder)

    def process(sidecar: Path) -> FileOutcome:
        media = _media_for(folder, sidecar, media_by_stem)
        if media is None:
            return FileOutcome.counted("orphaned", "No media file for this sidecar")

        remove_shadowing = (
            sidecar.suffix.lower() == ".json"
            and not (backup_dir / f"{media.stem}{CAPTION_SIDECAR_EXTENSIONS[0]}").is_file()
        )
        try:
            put_back_caption_bytes(
                media,
                folder / sidecar.name,
                sidecar.read_bytes(),
                remove_shadowing=remove_shadowing,
                journal=journal,
                changes=changes,
            )
        except MediaBusyError as exc:
            return FileOutcome.counted("busy", exc)
        except (CaptionConflictError, OSError) as exc:
            return FileOutcome.counted("write_error", exc)

        return FileOutcome.counted("success")

    return run_media_job(
        folder,
        sidecars,
        stats={
            "total": len(sidecars),
            "success": 0,
            "orphaned": 0,
            "busy": 0,
            "write_error": 0,
            "cancelled": 0,
        },
        process=process,
        on_progress=on_progress,
        should_cancel=should_cancel,
        processed_stat_keys=("success", "orphaned", "busy", "write_error"),
        claims=changes.claims,
    )


def restore_captions_error_message(stats: dict[str, int]) -> str | None:
    write_errors = count_stats(stats, "write_error", "busy")
    if write_errors == 0:
        return None
    return plural_message(
        write_errors,
        "Failed to restore 1 caption file.",
        "Failed to restore {n} caption files.",
    )


def _orphaned_backup_warning(count: int) -> str | None:
    if count == 0:
        return None
    if count == 1:
        return "1 backed up caption had no matching media file and was skipped."
    return f"{count} backed up captions had no matching media file and were skipped."


RESTORE_OUTCOME_RULES = OutcomeRules(
    warning_rules=(("orphaned", _orphaned_backup_warning),),
)


_IS_WINDOWS = os.name == "nt"


def _scan_backup_entries(
    folder: Path,
) -> tuple[dict[str, dict[str, os.DirEntry[str]]], list[str]]:
    """Scan ``.backup/`` once, returning entries grouped by ``normcase(stem)`` and every stem."""
    by_stem: dict[str, dict[str, os.DirEntry[str]]] = {}
    sidecar_stems: list[str] = []
    is_windows = _IS_WINDOWS
    try:
        with os.scandir(caption_backup_dir(folder)) as entries:
            for entry in entries:
                name = entry.name
                dot = name.rfind(".")
                if dot <= 0:
                    continue
                ext_lower = name[dot:].lower()
                if ext_lower not in CAPTION_SIDECAR_EXTENSIONS:
                    continue
                if ext_lower == ".json" and name.lower().endswith(NON_CAPTION_JSON_SUFFIXES):
                    continue
                try:
                    if not entry.is_file():
                        continue
                except OSError:
                    continue
                stem = name[:dot]
                stem_key = stem.lower() if is_windows else stem
                by_stem.setdefault(stem_key, {})[ext_lower] = entry
                sidecar_stems.append(stem_key)
    except OSError:
        return {}, []
    return by_stem, sidecar_stems


def _read_backup_entry(entry: os.DirEntry[str]) -> CaptionRead:
    try:
        stat = entry.stat()
    except OSError:
        return _UNREADABLE_BACKUP
    return caption_from_sidecar(entry.path, stat.st_mtime_ns, stat.st_size)


def _choose_backup_entry(
    entries: dict[str, os.DirEntry[str]], media_path: Path
) -> os.DirEntry[str]:
    if len(entries) == 1:
        return next(iter(entries.values()))
    preferred = caption_path_for(media_path).suffix.lower()
    if preferred in entries:
        return entries[preferred]
    for ext in CAPTION_SIDECAR_EXTENSIONS:
        if ext in entries:
            return entries[ext]
    return next(iter(entries.values()))


def plan_restore_captions(
    ctx: PlanContext, scope: Scope, _settings: RestoreCaptionsJobSettings
) -> OperationPlan:
    """Compare scoped media against ``.backup/`` in two scandirs without modifying files."""
    items = ctx.folder_view.files(scope)
    backup_by_stem, sidecar_stems = _scan_backup_entries(scope.folder)
    if not sidecar_stems:
        problem = None if scope.as_step else "No caption backup in this folder."
        return build_plan(
            items,
            _RESTORE_OUTCOMES,
            lambda _item: "skip",
            problem=problem,
            shared_stem=True,
        )

    stems = {
        stem_key_for_name(item.name) for item in items if item.media_type not in _NON_MEDIA_TYPES
    }
    current_reads = read_folder_captions(
        scope.folder, backup_by_stem.keys() & stems, normalized=True
    )
    backup_reads: dict[str, CaptionRead] = {}

    # A media selection never inspects orphans; a full-folder plan counts backups without media.
    orphaned = (
        0
        if scope.files is not None
        else sum(1 for stem_key in sidecar_stems if stem_key not in stems)
    )
    note = (
        f"{orphaned} {'backup has' if orphaned == 1 else 'backups have'} no media and will be "
        "skipped."
        if orphaned > 0
        else None
    )

    def classify(item: FolderFile) -> str:
        stem_key = stem_key_for_name(item.name)
        entries = backup_by_stem.get(stem_key)
        if entries is None:
            return "skip"
        backup_read = backup_reads.get(stem_key)
        if backup_read is None:
            backup_read = _read_backup_entry(_choose_backup_entry(entries, item.path))
            backup_reads[stem_key] = backup_read
        current_read = current_reads.get(stem_key, NO_CAPTION_FILE)
        if (
            backup_read.status != "unreadable"
            and current_read.status != "unreadable"
            and (current_read.text or "") == (backup_read.text or "")
        ):
            return "keep"
        return "write"

    return build_plan(items, _RESTORE_OUTCOMES, classify, note=note, shared_stem=True)


def _prepare_restore_captions(
    _ctx: RunContext, scope: Scope, _settings: RestoreCaptionsJobSettings
) -> None:
    validate_restore_captions_folder(scope.folder)


def _run_restore_captions(
    ctx: RunContext,
    scope: Scope,
    _settings: RestoreCaptionsJobSettings,
    _prepared: object,
) -> RunResult:
    raw = run_restore_captions_job(
        scope.folder,
        on_progress=ctx.on_progress,
        should_cancel=ctx.should_cancel,
        selected_paths=scope.files,
        journal=caption_undo_journal(ctx),
        changes=ctx.changes,
    )
    return caption_result(raw)


RESTORE_CAPTIONS_OPERATION: Operation[RestoreCaptionsJobSettings] = Operation(
    id="restore_captions",
    label="Restore captions",
    settings=RestoreCaptionsJobSettings,
    plan=plan_restore_captions,
    prepare=_prepare_restore_captions,
    run=_run_restore_captions,
    verdict=caption_verdict(
        "restore_captions", restore_captions_error_message, RESTORE_OUTCOME_RULES
    ),
    memory=None,
    step_settings=RestoreCaptionsJobSettings,
    undo=undo_caption_writes,
    undo_kind="undo",
    outcome_rules=RESTORE_OUTCOME_RULES,
    thread_prefix="restore-captions",
)
