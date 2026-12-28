"""Runs on a worker thread so it does not block the event loop."""

import json
import logging
from pathlib import Path
from time import perf_counter
from typing import Any

from dataforge.assets.changes import Changes
from dataforge.assets.constants import LAST_FOLDER_KEY
from dataforge.assets.folders import build_breadcrumbs, get_home_folder
from dataforge.assets.wire import FolderCoverOrder
from dataforge.library.folders import count_folders, list_subfolders
from dataforge.library.snapshots import SnapshotService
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
from dataforge.platform.db import Database
from dataforge.platform.errors import UnavailableError
from dataforge.platform.files.paths import normalize_user_path, resolve_path

logger = logging.getLogger(__name__)


def _unreadable_folder() -> UnavailableError:
    """Not an empty listing, which would misreport unreachable files."""
    return UnavailableError("This folder can't be read right now.")


def _remember_last_folder(db: Database, folder: Path) -> None:
    """Change detection re-lists every few seconds."""
    value = str(folder)
    if db.get_preference(LAST_FOLDER_KEY) == value:
        return
    db.set_preference(LAST_FOLDER_KEY, value)


def _prepare_folder_listing(
    folder: Path,
    *,
    db: Database,
    changes: Changes,
    snapshots: SnapshotService,
    remember_last: bool,
) -> tuple[FolderResponse, list[dict[str, Any]], float, float]:
    started = perf_counter()
    if remember_last:
        _remember_last_folder(db, folder)

    # Settle any open journaled file changes for this folder before scanning it.
    changes.settle_folder(folder)

    parent = folder.parent
    parent_path = None if parent == folder else str(resolve_path(parent))

    # Refresh inside SnapshotService's per-folder lock so concurrent writes cannot be overwritten.
    snapshot = snapshots.refresh(folder)
    if snapshot is None:
        raise _unreadable_folder()
    scan = snapshot.scan
    scanned = perf_counter()

    # Counts come from /api/folders/subfolder-stats.
    subfolders = [
        {"name": entry.name, "path": str(entry.path), "hidden": entry.hidden} for entry in scan.dirs
    ]
    shell = FolderResponse(
        path=str(folder),
        home=str(get_home_folder()),
        parent=parent_path,
        breadcrumbs=build_breadcrumbs(folder),
        subfolders=subfolders,
        items=[],
        has_sysprompt=scan.sysprompt is not None,
        sysprompt_applies=snapshot.flags.sysprompt_applies,
        has_caption_backup=snapshot.flags.has_caption_backup,
        has_caption_rules=scan.caption_rules is not None,
        note=read_folder_note(scan.note.path) if scan.note is not None else "",
        item_count=len(snapshot.items),
        subfolder_count=len(subfolders),
        revision=snapshot.revision,
    )
    return shell, snapshot.items, started, scanned


def build_folder_response(
    folder: Path,
    *,
    db: Database,
    changes: Changes,
    snapshots: SnapshotService,
    remember_last: bool = True,
) -> FolderResponse:
    shell, items, started, scanned = _prepare_folder_listing(
        folder,
        db=db,
        changes=changes,
        snapshots=snapshots,
        remember_last=remember_last,
    )
    listed = perf_counter()
    response = FolderResponse(
        path=shell.path,
        home=shell.home,
        parent=shell.parent,
        breadcrumbs=shell.breadcrumbs,
        subfolders=shell.subfolders,
        items=items,
        has_sysprompt=shell.has_sysprompt,
        sysprompt_applies=shell.sysprompt_applies,
        has_caption_backup=shell.has_caption_backup,
        has_caption_rules=shell.has_caption_rules,
        note=shell.note,
        item_count=len(items),
        subfolder_count=shell.subfolder_count,
        revision=shell.revision,
    )
    logger.debug(
        "folder %s: %d items, %d subfolders (scan %.3fs, list %.3fs, assemble %.3fs)",
        folder,
        len(items),
        shell.subfolder_count,
        scanned - started,
        listed - scanned,
        perf_counter() - listed,
    )
    return response


def build_folder_response_json(
    folder: Path,
    *,
    db: Database,
    changes: Changes,
    snapshots: SnapshotService,
    remember_last: bool = True,
) -> str:
    """Serialize pre-built snapshot items directly without re-validating 10k nested models."""
    shell, items, started, scanned = _prepare_folder_listing(
        folder,
        db=db,
        changes=changes,
        snapshots=snapshots,
        remember_last=remember_last,
    )
    listed = perf_counter()
    payload = shell.model_dump()
    payload["items"] = items
    encoded = json.dumps(payload, separators=(",", ":"), allow_nan=False)
    logger.debug(
        "folder %s: %d items, %d subfolders (scan %.3fs, list %.3fs, assemble %.3fs)",
        folder,
        len(items),
        shell.subfolder_count,
        scanned - started,
        listed - scanned,
        perf_counter() - listed,
    )
    return encoded


def build_folder_changes(
    folder: Path,
    since: int | None,
    *,
    db: Database,
    snapshots: SnapshotService,
    remember_last: bool = False,
) -> FolderChangesResponse:
    """Return a delta since ``since``, or ``full=True`` when unknown, stale, or shell changed."""
    if remember_last:
        _remember_last_folder(db, folder)
    snapshot = snapshots.refresh(folder)
    if snapshot is None:
        raise _unreadable_folder()

    if since is None or since <= 0:
        return FolderChangesResponse(full=True, revision=snapshot.revision)

    delta = snapshots.changes_since(folder, since)
    if delta is None:
        return FolderChangesResponse(full=True, revision=snapshot.revision)

    return FolderChangesResponse(
        full=False,
        revision=delta.revision,
        changed=[*delta.added, *delta.updated],
        removed=[str(folder / name) for name in delta.removed],
        stale_subfolders=list(delta.stale_subfolders),
    )


def build_folder_counts_response(
    paths: list[str], *, snapshots: SnapshotService
) -> FolderCountsResponse:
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
            for entry in count_folders([Path(path) for path in asked], snapshots=snapshots)
        ]
    )


def build_subfolder_stats_response(
    folder: Path, cover_order: FolderCoverOrder, *, snapshots: SnapshotService
) -> SubfolderStatsResponse:
    started = perf_counter()
    subfolders = list_subfolders(folder, cover_order, snapshots=snapshots)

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
