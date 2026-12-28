"""Runs on a worker thread so it does not block the event loop."""

import logging
from pathlib import Path
from time import perf_counter

from dataforge.assets.changes import current_changes
from dataforge.assets.constants import LAST_FOLDER_KEY, STAGING_DIR_NAME, WATERMARK_DIR_NAME
from dataforge.assets.folders import build_breadcrumbs, get_home_folder
from dataforge.assets.scan import scan_folder
from dataforge.assets.wire import FolderCoverOrder
from dataforge.library.fingerprint import (
    folder_signature_from_scan,
    recall_folder_signature,
    remember_folder_signature,
)
from dataforge.library.folders import count_folders, list_subfolders
from dataforge.library.snapshots import current_snapshots
from dataforge.library.wire import (
    FolderChangesResponse,
    FolderCounts,
    FolderCountsResponse,
    FolderCoverItem,
    FolderResponse,
    SubfolderStats,
    SubfolderStatsResponse,
)
from dataforge.modules.captions.note import read_folder_note
from dataforge.platform.db import get_preference, set_preference
from dataforge.platform.errors import UnavailableError
from dataforge.platform.files.paths import normalize_user_path, resolve_path

logger = logging.getLogger(__name__)


def _unreadable_folder() -> UnavailableError:
    """Not an empty listing, which would misreport unreachable files."""
    return UnavailableError("This folder can't be read right now.")


def _remember_last_folder(folder: Path) -> None:
    """Change detection re-lists every few seconds."""
    value = str(folder)
    if get_preference(LAST_FOLDER_KEY) == value:
        return
    set_preference(LAST_FOLDER_KEY, value)


def build_folder_response(folder: Path, *, remember_last: bool = True) -> FolderResponse:
    started = perf_counter()
    if remember_last:
        _remember_last_folder(folder)

    # Settle any open journaled file changes for this folder before scanning it.
    current_changes().settle_folder(folder)

    parent = folder.parent
    parent_path = None if parent == folder else str(resolve_path(parent))

    scan = scan_folder(folder)
    if scan is None:
        raise _unreadable_folder()
    scanned = perf_counter()

    # Counts come from /api/folders/subfolder-stats.
    subfolders = [
        {"name": entry.name, "path": str(entry.path), "hidden": entry.hidden} for entry in scan.dirs
    ]
    snapshot = current_snapshots().refresh(folder, scan=scan)
    items = [] if snapshot is None else list(snapshot.items)
    signature = folder_signature_from_scan(scan)
    remember_folder_signature(folder, signature)
    listed = perf_counter()

    response = FolderResponse(
        path=str(folder),
        home=str(get_home_folder()),
        parent=parent_path,
        breadcrumbs=build_breadcrumbs(folder),
        subfolders=subfolders,
        items=items,
        has_sysprompt=scan.sysprompt is not None,
        sysprompt_applies=signature.flags.sysprompt_applies,
        has_caption_backup=signature.flags.has_caption_backup,
        has_caption_rules=scan.caption_rules is not None,
        note=read_folder_note(scan.note.path) if scan.note is not None else "",
        item_count=len(items),
        subfolder_count=len(subfolders),
        fingerprint=signature.fingerprint,
    )

    logger.debug(
        "folder %s: %d items, %d subfolders (scan %.3fs, list %.3fs, assemble %.3fs)",
        folder,
        len(items),
        len(subfolders),
        scanned - started,
        listed - scanned,
        perf_counter() - listed,
    )
    return response


def build_folder_changes(
    folder: Path, since: str, *, remember_last: bool = False
) -> FolderChangesResponse:
    """When there is no baseline, or a shell or flag changed."""
    if remember_last:
        _remember_last_folder(folder)
    scan = scan_folder(folder)
    if scan is None:
        raise _unreadable_folder()

    signature = folder_signature_from_scan(scan)
    remember_folder_signature(folder, signature)

    baseline = recall_folder_signature(folder, since)
    if baseline is None or baseline.shell != signature.shell or baseline.flags != signature.flags:
        return FolderChangesResponse(full=True, fingerprint=signature.fingerprint)

    changed = {name for name, item in signature.items.items() if baseline.items.get(name) != item}
    removed = sorted(baseline.items.keys() - signature.items.keys())

    return FolderChangesResponse(
        full=False,
        fingerprint=signature.fingerprint,
        changed=current_snapshots().items_named(scan, changed),
        removed=[str(folder / name) for name in removed],
        stale_subfolders=[
            str(folder / name)
            for name, before, after in (
                (STAGING_DIR_NAME, baseline.staging, signature.staging),
                (WATERMARK_DIR_NAME, baseline.watermarked, signature.watermarked),
            )
            if before != after
        ],
    )


def build_folder_counts_response(paths: list[str]) -> FolderCountsResponse:
    # Keyed by the caller's spelling, which it matches its own entries against.
    asked: dict[str, str] = {}
    for path in paths:
        try:
            asked[str(normalize_user_path(path))] = path
        except OSError, ValueError:
            continue
    return FolderCountsResponse(
        folders=[
            FolderCounts(
                path=asked[entry["path"]],
                file_count=entry["file_count"],
                captioned_count=entry["captioned_count"],
            )
            for entry in count_folders([Path(path) for path in asked])
        ]
    )


def build_subfolder_stats_response(
    folder: Path, cover_order: FolderCoverOrder
) -> SubfolderStatsResponse:
    started = perf_counter()
    subfolders = list_subfolders(folder, cover_order)

    logger.debug(
        "subfolder stats %s: %d folders in %.3fs",
        folder,
        len(subfolders),
        perf_counter() - started,
    )
    return SubfolderStatsResponse(
        folder=str(folder),
        subfolders=[
            SubfolderStats(
                path=entry["path"],
                file_count=entry["file_count"],
                captioned_count=entry["captioned_count"],
                issue_count=entry["issue_count"],
                duplicate_count=entry["duplicate_count"],
                cover=[FolderCoverItem.model_validate(cover) for cover in entry["cover"]],
            )
            for entry in subfolders
        ],
    )
