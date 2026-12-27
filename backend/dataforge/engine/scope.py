from __future__ import annotations

import os
from pathlib import Path
from typing import Literal

from dataforge.engine.folder_view import ScanFolderView
from dataforge.platform.files.paths import resolve_path

MediaOrder = Literal["mtime", "name"]


def _mtime_key(path: Path) -> tuple[float, str]:
    return (os.path.getmtime(path), path.name.lower())


def _name_key(path: Path) -> tuple[float, str]:
    return (0.0, path.name.lower())


def require_folder(folder: Path) -> None:
    if not folder.is_dir():
        raise ValueError("Folder not found")


def list_folder_media(
    folder: Path,
    extensions: set[str],
    *,
    order: MediaOrder = "name",
) -> list[Path]:
    """In a stable processing order."""
    try:
        entries = sorted(folder.iterdir(), key=_mtime_key if order == "mtime" else _name_key)
    except OSError:
        return []

    media: list[Path] = []
    for entry in entries:
        try:
            if not entry.is_file():
                continue
        except OSError:
            continue

        if entry.suffix.lower() in extensions:
            media.append(entry)

    return media


def resolve_selected_media(folder: Path, paths: list[str] | None) -> list[Path] | None:
    """``None`` means every eligible file; an empty list is refused."""
    if paths is None:
        return None
    if not paths:
        raise ValueError("Select at least one file")
    return ScanFolderView(folder).resolve_paths(paths)


def _fast_path_key(path: Path) -> tuple[str, str]:
    return (os.path.normcase(os.path.normpath(str(path.parent))), os.path.normcase(path.name))


def filter_media_list(media_files: list[Path], selected: list[Path] | None) -> list[Path]:
    if selected is None:
        return media_files

    # Fast filename+parent match avoids O(N) OS resolve syscalls when paths are already canonical.
    selected_fast = {_fast_path_key(path) for path in selected}
    filtered = [
        media_path for media_path in media_files if _fast_path_key(media_path) in selected_fast
    ]
    if not filtered and selected:
        selected_set = {resolve_path(path) for path in selected}
        filtered = [
            media_path for media_path in media_files if resolve_path(media_path) in selected_set
        ]
    if not filtered:
        raise ValueError("No matching media files found for the selection")
    return filtered
