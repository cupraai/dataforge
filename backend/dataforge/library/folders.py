from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from functools import partial
from pathlib import Path

from dataforge.assets.scan import scan_folder
from dataforge.assets.wire import FolderCoverOrder
from dataforge.library.listing import FolderSummary, summarize_folder_contents
from dataforge.library.snapshots import SnapshotService
from dataforge.platform.errors import ConflictError, InvalidInputError, StorageError
from dataforge.platform.files.paths import resolve_path, sanitize_entry_name


class SubfolderSummary(FolderSummary):
    name: str
    path: str


def _subfolder_with_stats(
    entry: Path,
    cover_order: FolderCoverOrder = "oldest",
    *,
    snapshots: SnapshotService,
) -> SubfolderSummary:
    return {
        "name": entry.name,
        "path": str(entry),
        **summarize_folder_contents(entry, cover_order=cover_order, snapshots=snapshots),
    }


def _iter_child_directories(folder: Path) -> list[Path]:
    scan = scan_folder(folder)
    if scan is None:
        return []
    return [entry.path for entry in scan.dirs]


def create_subfolder(parent: Path, name: str, *, snapshots: SnapshotService) -> SubfolderSummary:
    folder_name = sanitize_entry_name(name)
    if folder_name is None:
        raise InvalidInputError("Invalid folder name")

    destination = parent / folder_name
    if destination.exists():
        raise ConflictError("Folder already exists")

    try:
        destination.mkdir()
    except OSError as exc:
        raise StorageError(f"Failed to create folder: {exc}") from exc

    return _subfolder_with_stats(resolve_path(destination), snapshots=snapshots)


def list_subfolders(
    folder: Path,
    cover_order: FolderCoverOrder = "oldest",
    *,
    snapshots: SnapshotService,
) -> list[SubfolderSummary]:
    subfolder_entries = _iter_child_directories(folder)
    if not subfolder_entries:
        return []

    summarize = partial(_subfolder_with_stats, cover_order=cover_order, snapshots=snapshots)
    max_workers = min(8, len(subfolder_entries))
    if max_workers <= 1:
        return [summarize(entry) for entry in subfolder_entries]

    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        return list(pool.map(summarize, subfolder_entries))


def count_folders(folders: list[Path], *, snapshots: SnapshotService) -> list[SubfolderSummary]:
    """Counts for folders that need not be siblings; missing and unreadable ones are left out."""
    readable = [folder for folder in folders if folder.is_dir()]
    if not readable:
        return []
    summarize = partial(_subfolder_with_stats, snapshots=snapshots)
    with ThreadPoolExecutor(max_workers=min(8, len(readable))) as pool:
        return list(pool.map(summarize, readable))
