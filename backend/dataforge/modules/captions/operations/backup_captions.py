from __future__ import annotations

import os
from pathlib import Path

from dataforge.assets.claims import MediaBusyError
from dataforge.assets.constants import (
    CAPTION_BACKUP_DIR_NAME,
    CAPTION_SIDECAR_EXTENSIONS,
    MEDIA_EXTENSIONS,
)
from dataforge.engine.messages import count_stats, plural_message
from dataforge.engine.outcome import NO_WARNING_OUTCOME_RULES, OutcomeRules
from dataforge.engine.runner import FileOutcome, ProgressCallback, ShouldCancel, run_media_job
from dataforge.engine.scope import filter_media_list, list_folder_media, require_folder
from dataforge.modules.captions.batch import run_caption_job
from dataforge.modules.captions.files import (
    CAPTION_READ_ERROR,
    CaptionConflictError,
    CaptionTarget,
    caption_path_for,
    is_caption_sidecar_name,
    load_backup_caption,
    load_reference_caption,
    put_back_caption_bytes,
)
from dataforge.platform.files.write import copy_file_atomic
from dataforge.platform.time_format import optional_iso_timestamp


def caption_backup_dir(folder: Path) -> Path:
    return folder / CAPTION_BACKUP_DIR_NAME


def ensure_backup_dir(folder: Path) -> Path:
    """Create ``.backup`` when absent, refusing a symlinked backup folder."""
    backup_dir = caption_backup_dir(folder)
    if backup_dir.is_symlink():
        raise ValueError(f"{CAPTION_BACKUP_DIR_NAME} cannot be a symbolic link")
    try:
        backup_dir.mkdir(exist_ok=True)
    except OSError as exc:
        raise ValueError(f"Could not create {CAPTION_BACKUP_DIR_NAME} folder: {exc}") from exc
    if backup_dir.is_symlink() or not backup_dir.is_dir():
        raise ValueError(f"{CAPTION_BACKUP_DIR_NAME} must be a folder")
    return backup_dir


def list_backup_captions_media(folder: Path) -> list[Path]:
    return list_folder_media(folder, MEDIA_EXTENSIONS, order="name")


def back_up_caption(caption: Path, backup_dir: Path) -> bool:
    """Back up the current caption before an edit; once per caption, never per file."""
    if not caption.is_file():
        return False
    target = backup_dir / caption.name
    if target.exists() and not target.is_file():
        raise OSError(f"Caption backup path is not a file: {target.name}")
    copy_file_atomic(caption, target)
    return True


def list_backup_sidecars(folder: Path) -> list[Path]:
    sidecars = list_folder_media(
        caption_backup_dir(folder), set(CAPTION_SIDECAR_EXTENSIONS), order="name"
    )
    return [sidecar for sidecar in sidecars if is_caption_sidecar_name(sidecar.name)]


def has_caption_backup(folder: Path) -> bool:
    """Stops at the first caption: the folder watch asks on every scan."""
    try:
        with os.scandir(caption_backup_dir(folder)) as entries:
            return any(_is_caption_file(entry) for entry in entries)
    except OSError:
        return False


def _is_caption_file(entry: os.DirEntry) -> bool:
    try:
        is_file = entry.is_file()
    except OSError:
        return False
    return is_file and is_caption_sidecar_name(entry.name)


def _media_index(folder: Path) -> dict[str, Path]:
    """Stem-to-media map matching extensions case-insensitively."""
    index: dict[str, Path] = {}
    for media in list_folder_media(folder, MEDIA_EXTENSIONS, order="name"):
        index.setdefault(os.path.normcase(media.stem), media)
    return index


def _media_for(folder: Path, sidecar: Path, index: dict[str, Path] | None = None) -> Path | None:
    """``None`` once the media is gone."""
    lookup = _media_index(folder) if index is None else index
    return lookup.get(os.path.normcase(sidecar.stem))


def _select_backup_sidecars(folder: Path, selected_paths: list[Path] | None) -> list[Path]:
    sidecars = list_backup_sidecars(folder)
    if selected_paths is None:
        return sidecars

    selected_stems = {path.stem for path in selected_paths}
    filtered = [sidecar for sidecar in sidecars if sidecar.stem in selected_stems]
    if not filtered:
        raise ValueError("No backed up captions found for the selection")
    return filtered


def validate_backup_captions_folder(folder: Path) -> None:
    require_folder(folder)

    media_files = list_backup_captions_media(folder)
    if not media_files:
        raise ValueError("No supported images or videos found in folder")

    if not any(caption_path_for(media_path).is_file() for media_path in media_files):
        raise ValueError("No captions found to back up")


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


def preview_restore_captions(
    folder: Path,
    *,
    selected_paths: list[Path] | None = None,
) -> dict[str, object]:
    """What a restore would change; whitespace-only differences count as unchanged."""
    validate_restore_captions_folder(folder)

    sidecars = _select_backup_sidecars(folder, selected_paths)
    media_by_stem = _media_index(folder)
    counts: dict[str, int] = {"changed": 0, "missing": 0, "unchanged": 0, "orphaned": 0}
    unchanged_paths: list[str] = []
    samples: list[dict[str, object]] = []
    newest_mtime: float | None = None

    for sidecar in sidecars:
        try:
            mtime = sidecar.stat().st_mtime
            if newest_mtime is None or mtime > newest_mtime:
                newest_mtime = mtime
        except OSError:
            pass

        media = _media_for(folder, sidecar, media_by_stem)
        if media is None:
            counts["orphaned"] += 1
            continue

        backup = load_backup_caption(media)
        current, status, revision = load_reference_caption(media)
        error = None
        if backup is None:
            error = "Could not read the backed up caption"
        elif status == CAPTION_READ_ERROR:
            error = "Could not read the current caption"

        if error is None and (current or "") == backup:
            counts["unchanged"] += 1
            unchanged_paths.append(str(media))
            continue

        counts["missing" if error is None and current is None else "changed"] += 1
        samples.append(
            {
                "name": media.name,
                "path": str(media),
                "version": _media_version(media),
                "backup": backup or "",
                "current": current,
                "revision": revision,
                "error": error,
            }
        )

    return {
        "total": len(sidecars),
        **counts,
        "unchanged_paths": unchanged_paths,
        "updated_at": optional_iso_timestamp(newest_mtime),
        "samples": samples,
    }


def run_backup_captions_job(
    folder: Path,
    *,
    on_progress: ProgressCallback | None = None,
    should_cancel: ShouldCancel | None = None,
    selected_paths: list[Path] | None = None,
) -> dict[str, object]:
    validate_backup_captions_folder(folder)

    media_files = filter_media_list(list_backup_captions_media(folder), selected_paths)
    backup_dir = ensure_backup_dir(folder)

    def process(target: CaptionTarget) -> FileOutcome:
        try:
            if not back_up_caption(target.caption, backup_dir):
                return FileOutcome.counted("skipped", "No sidecar to back up")
        except OSError as exc:
            return FileOutcome.counted("write_error", exc)

        return FileOutcome(status="success", stats={"success": 1, "sidecars": 1})

    return run_caption_job(
        folder,
        media_files,
        stats={
            "total": len(media_files),
            "success": 0,
            "sidecars": 0,
            "skipped": 0,
            "write_error": 0,
            "cancelled": 0,
        },
        process=process,
        on_progress=on_progress,
        should_cancel=should_cancel,
        processed_stat_keys=("success", "skipped", "write_error"),
    )


def run_restore_captions_job(
    folder: Path,
    *,
    on_progress: ProgressCallback | None = None,
    should_cancel: ShouldCancel | None = None,
    selected_paths: list[Path] | None = None,
) -> dict[str, object]:
    validate_restore_captions_folder(folder)

    sidecars = _select_backup_sidecars(folder, selected_paths)
    media_by_stem = _media_index(folder)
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
    )


def backup_captions_error_message(stats: dict[str, int]) -> str | None:
    write_errors = count_stats(stats, "write_error")
    if write_errors == 0:
        return None
    return plural_message(
        write_errors,
        "Failed to back up the caption for 1 file.",
        "Failed to back up captions for {n} files.",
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


BACKUP_OUTCOME_RULES = NO_WARNING_OUTCOME_RULES
RESTORE_OUTCOME_RULES = OutcomeRules(
    warning_rules=(("orphaned", _orphaned_backup_warning),),
)
