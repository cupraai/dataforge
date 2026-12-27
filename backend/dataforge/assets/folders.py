import os
import subprocess
import sys
from functools import partial
from pathlib import Path

from fastapi import HTTPException

from dataforge.assets.constants import LAST_FOLDER_KEY
from dataforge.assets.errors import folder_not_found
from dataforge.assets.scan import scan_folder
from dataforge.assets.wire import FolderRoot
from dataforge.platform.db import get_preference
from dataforge.platform.files.paths import (
    folder_display_name,
    normalize_user_path,
    resolve_path,
    sanitize_entry_name,
)
from dataforge.platform.files.posix_volumes import list_posix_volumes
from dataforge.platform.files.trash import delete_empty_dir
from dataforge.platform.files.windows_drives import list_windows_drives
from dataforge.platform.files.write import retry_while_locked


def get_home_folder() -> Path:
    return Path.home().resolve()


def list_folder_roots() -> list[FolderRoot]:
    roots = [FolderRoot(name="Home", path=str(get_home_folder()), kind="home")]

    if os.name == "nt":
        roots.extend(
            FolderRoot(name=drive.root, path=drive.root, kind=drive.kind, label=drive.label)
            for drive in list_windows_drives()
        )
    else:
        roots.append(FolderRoot(name="/", path="/", kind="root"))
        roots.extend(
            FolderRoot(name=volume.label, path=volume.path, kind=volume.kind)
            for volume in list_posix_volumes()
        )

    return roots


def resolve_folder(path: str) -> Path:
    folder = normalize_user_path(path)
    if not folder.exists():
        raise folder_not_found()
    if not folder.is_dir():
        raise HTTPException(status_code=400, detail="Path is not a directory")
    return resolve_path(folder)


def build_breadcrumbs(folder: Path) -> list[dict[str, str]]:
    folder = resolve_path(folder)
    chain: list[Path] = []
    current = folder
    while True:
        chain.append(current)
        parent = current.parent
        if parent == current:
            break
        current = parent
    chain.reverse()

    crumbs: list[dict[str, str]] = []
    for item in chain:
        crumbs.append({"name": folder_display_name(item), "path": str(item)})
    return crumbs


def list_child_folders(folder: Path) -> list[dict[str, str | bool]]:
    scan = scan_folder(folder)
    if scan is None:
        return []
    return [
        {"name": entry.name, "path": str(entry.path), "hidden": entry.hidden} for entry in scan.dirs
    ]


def _empty_folder_parent(folder: Path, action: str) -> Path:
    """The parent of an empty non-root ``folder``; hidden entries count."""
    parent = folder.parent
    if parent == folder:
        raise HTTPException(status_code=400, detail=f"Cannot {action} a drive root")

    try:
        with os.scandir(folder) as entries:
            names = sorted((entry.name for entry in entries), key=lambda name: (name.lower(), name))
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"Failed to read folder: {exc}") from exc

    if names:
        extra = f" and {len(names) - 1} more" if len(names) > 1 else ""
        raise HTTPException(
            status_code=409,
            detail=f"Folder is not empty: contains {names[0]}{extra}",
        )

    return parent


def delete_empty_folder(folder: Path) -> tuple[Path, bool]:
    """Delete ``folder`` only if empty, hidden entries included.

    Returns the parent and whether the folder went to the trash.
    """
    parent = _empty_folder_parent(folder, "delete")

    try:
        recycled = delete_empty_dir(folder)
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"Failed to delete folder: {exc}") from exc

    return parent, recycled


def rename_empty_folder(folder: Path, name: str) -> Path:
    """Rename ``folder`` only if empty, hidden entries included; returns the new path."""
    new_name = sanitize_entry_name(name)
    if new_name is None:
        raise HTTPException(status_code=400, detail="Invalid folder name")

    destination = _empty_folder_parent(folder, "rename") / new_name
    if new_name == folder.name:
        return folder
    # A change of case on a case-insensitive disk is no clash.
    if destination.exists() and not destination.samefile(folder):
        raise HTTPException(status_code=409, detail="Folder already exists")

    try:
        retry_while_locked(partial(folder.rename, destination))
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"Failed to rename folder: {exc}") from exc

    return destination


class FolderExplorerError(Exception):
    """The OS file manager could not open the folder."""


class MediaPreviewError(Exception):
    """The OS viewer could not open the file."""


def _open_with_os_handler(
    target: Path,
    *,
    error: type[Exception],
    unavailable: str,
    failed: str,
) -> None:
    path = str(target)

    try:
        if sys.platform == "win32":
            os.startfile(path)
            return
        if sys.platform == "darwin":
            subprocess.run(["open", path], check=True)
            return
        subprocess.run(["xdg-open", path], check=True)
    except FileNotFoundError as exc:
        raise error(unavailable) from exc
    except (OSError, subprocess.SubprocessError) as exc:
        raise error(f"{failed}: {exc}") from exc


def open_folder_in_file_manager(folder: Path) -> None:
    _open_with_os_handler(
        folder,
        error=FolderExplorerError,
        unavailable="File manager is not available on this system",
        failed="Failed to open folder",
    )


def open_file_in_default_viewer(file_path: Path) -> None:
    _open_with_os_handler(
        file_path,
        error=MediaPreviewError,
        unavailable="Default viewer is not available on this system",
        failed="Failed to open file",
    )


def resolve_initial_folder(path: str | None) -> Path:
    if path:
        return resolve_folder(path)

    saved = get_preference(LAST_FOLDER_KEY)
    if saved:
        try:
            saved_path = normalize_user_path(saved)
        except OSError:
            saved_path = None
        if saved_path is not None and saved_path.is_dir():
            return resolve_path(saved_path)

    return get_home_folder()
