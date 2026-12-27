from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from functools import partial
from pathlib import Path

from fastapi import HTTPException

from dataforge.assets.scan import scan_folder
from dataforge.assets.wire import FolderCoverOrder
from dataforge.library.listing import FolderSummary, summarize_folder_contents
from dataforge.platform.files.paths import resolve_path, sanitize_entry_name


class SubfolderSummary(FolderSummary):
    name: str
    path: str


def _subfolder_with_stats(
    entry: Path, cover_order: FolderCoverOrder = "oldest"
) -> SubfolderSummary:
    return {
        "name": entry.name,
        "path": str(entry),
        **summarize_folder_contents(entry, cover_order),
    }


def _iter_child_directories(folder: Path) -> list[Path]:
    scan = scan_folder(folder)
    if scan is None:
        return []
    return [entry.path for entry in scan.dirs]


def create_subfolder(parent: Path, name: str) -> SubfolderSummary:
    folder_name = sanitize_entry_name(name)
    if folder_name is None:
        raise HTTPException(status_code=400, detail="Invalid folder name")

    destination = parent / folder_name
    if destination.exists():
        raise HTTPException(status_code=409, detail="Folder already exists")

    try:
        destination.mkdir()
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"Failed to create folder: {exc}") from exc

    return _subfolder_with_stats(resolve_path(destination))


def list_subfolders(
    folder: Path, cover_order: FolderCoverOrder = "oldest"
) -> list[SubfolderSummary]:
    subfolder_entries = _iter_child_directories(folder)
    if not subfolder_entries:
        return []

    summarize = partial(_subfolder_with_stats, cover_order=cover_order)
    max_workers = min(8, len(subfolder_entries))
    if max_workers <= 1:
        return [summarize(entry) for entry in subfolder_entries]

    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        return list(pool.map(summarize, subfolder_entries))


def count_folders(folders: list[Path]) -> list[SubfolderSummary]:
    """Counts for folders that need not be siblings; missing and unreadable ones are left out."""
    readable = [folder for folder in folders if folder.is_dir()]
    if not readable:
        return []
    with ThreadPoolExecutor(max_workers=min(8, len(readable))) as pool:
        return list(pool.map(_subfolder_with_stats, readable))
