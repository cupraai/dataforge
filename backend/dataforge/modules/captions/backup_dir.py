"""Caption ``.backup`` folder helpers shared across caption operations."""

from __future__ import annotations

import os
import shutil
import tempfile
from pathlib import Path

from dataforge.assets.changes import Changes
from dataforge.assets.constants import CAPTION_BACKUP_DIR_NAME, CAPTION_SIDECAR_EXTENSIONS
from dataforge.engine.scope import list_folder_media
from dataforge.modules.captions.constants import CAPTION_CLAIM_WAIT_SECONDS
from dataforge.modules.captions.files import is_caption_sidecar_name
from dataforge.platform.files.publish import unlink_quietly
from dataforge.platform.time_format import optional_iso_timestamp


def _replace_direct(staged: Path, target: Path, _stale: Path) -> None:
    os.replace(staged, target)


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


def back_up_caption(caption: Path, backup_dir: Path, *, changes: Changes) -> bool:
    """Back up the current caption before an edit; once per caption, never per file."""
    if not caption.is_file():
        return False
    target = backup_dir / caption.name
    if target.exists() and not target.is_file():
        raise OSError(f"Caption backup path is not a file: {target.name}")
    with changes.begin(
        [target], "caption", wait_s=CAPTION_CLAIM_WAIT_SECONDS, direction="replace"
    ) as change:
        descriptor, temp_name = tempfile.mkstemp(prefix=".write-", suffix=".tmp", dir=backup_dir)
        os.close(descriptor)
        temp_path = Path(temp_name)
        try:
            shutil.copy2(caption, temp_path)
            change.replace(target, temp_path, publish=_replace_direct)
        finally:
            unlink_quietly(temp_path)
    return True


def list_backup_sidecars(folder: Path) -> list[Path]:
    sidecars = list_folder_media(
        caption_backup_dir(folder), set(CAPTION_SIDECAR_EXTENSIONS), order="mtime"
    )
    return [sidecar for sidecar in sidecars if is_caption_sidecar_name(sidecar.name)]


def _is_caption_file(entry: os.DirEntry[str]) -> bool:
    try:
        is_file = entry.is_file()
    except OSError:
        return False
    return is_file and is_caption_sidecar_name(entry.name)


def has_caption_backup(folder: Path) -> bool:
    """Stops at the first caption: the folder watch asks on every scan."""
    try:
        with os.scandir(caption_backup_dir(folder)) as entries:
            return any(_is_caption_file(entry) for entry in entries)
    except OSError:
        return False


def summarize_caption_backup(folder: Path) -> dict[str, object]:
    """Count backup sidecars and newest mtime in one scandir without reading file contents."""
    total = 0
    newest_mtime: float | None = None
    try:
        with os.scandir(caption_backup_dir(folder)) as entries:
            for entry in entries:
                if not _is_caption_file(entry):
                    continue
                total += 1
                try:
                    mtime = entry.stat().st_mtime
                except OSError:
                    continue
                if newest_mtime is None or mtime > newest_mtime:
                    newest_mtime = mtime
    except OSError:
        return {"exists": False, "total": 0, "updated_at": None}
    return {
        "exists": total > 0,
        "total": total,
        "updated_at": optional_iso_timestamp(newest_mtime),
    }
