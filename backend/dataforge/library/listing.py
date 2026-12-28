"""Folder listing and summary helpers delegating to :class:`SnapshotService`."""

from __future__ import annotations

from pathlib import Path

from dataforge.assets.scan import FolderScan
from dataforge.assets.wire import FolderCoverOrder
from dataforge.library.snapshots import (
    FOLDER_COVER_SIZE,
    FolderCounts,
    FolderCoverEntry,
    FolderSummary,
    SnapshotService,
    folder_cover,
)

__all__ = [
    "FOLDER_COVER_SIZE",
    "FolderCounts",
    "FolderCoverEntry",
    "FolderSummary",
    "folder_cover",
    "list_media_from_scan",
    "media_items_named",
    "summarize_folder_contents",
]


def summarize_folder_contents(
    folder: Path, *, snapshots: SnapshotService, cover_order: FolderCoverOrder = "oldest"
) -> FolderSummary:
    return snapshots.summarize(folder, cover_order=cover_order)


def list_media_from_scan(scan: FolderScan, *, snapshots: SnapshotService) -> list[dict]:
    return snapshots.build_from_scan(scan)


def media_items_named(
    scan: FolderScan, names: set[str], *, snapshots: SnapshotService
) -> list[dict]:
    return snapshots.items_named(scan, names)
