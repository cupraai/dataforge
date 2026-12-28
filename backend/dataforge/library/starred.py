"""The Starred gallery's listing: starred media gathered from every folder that holds some."""

from __future__ import annotations

import logging
import os
import sys
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from dataforge.assets.scan import scan_folder
from dataforge.assets.stars import StarRow, all_star_rows, set_star_times, star_name_key
from dataforge.library.snapshots import SnapshotService
from dataforge.library.wire import GalleryItem, StarredResponse
from dataforge.platform.constants import POSIX_VOLUME_PARENTS
from dataforge.platform.db import Database

logger = logging.getLogger(__name__)

#: Each folder is scanned whole, and a dead network drive holds its worker until it times out.
_MAX_SCAN_WORKERS = 8


def _posix_volume_is_mounted(folder: Path) -> bool:
    """False when ``folder`` sits under a POSIX mount parent with no active mount."""
    parents = POSIX_VOLUME_PARENTS.get(sys.platform, ())
    text = str(folder)
    matched_parent = next(
        (parent for parent in parents if text == parent or text.startswith(parent + "/")),
        None,
    )
    if matched_parent is None:
        return True
    prefix = matched_parent.rstrip("/") + "/"
    for ancestor in (folder, *folder.parents):
        ancestor_text = str(ancestor)
        if not ancestor_text.startswith(prefix):
            break
        if os.path.ismount(ancestor):
            return True
    return False


def _folder_is_gone(folder: Path) -> bool:
    """A missing folder on a reachable drive was deleted; an unplugged drive may come back."""
    try:
        if folder.exists():
            return False
        if not Path(folder.anchor).exists():
            return False
        if os.name != "nt":
            return _posix_volume_is_mounted(folder)
        return True
    except OSError:
        return False


def _list_folder(
    folder: Path, rows: list[StarRow], *, snapshots: SnapshotService
) -> tuple[list[dict], list[Path], int]:
    """``(items, rows to forget, unavailable count)`` for one folder's starred files."""
    scan = scan_folder(folder)
    if scan is None:
        if _folder_is_gone(folder):
            return [], [row.path for row in rows], 0
        return [], [], len(rows)

    present = {star_name_key(media.name): media.name for media in scan.media}
    names: set[str] = set()
    gone: list[Path] = []
    for row in rows:
        name = present.get(star_name_key(row.path.name))
        if name is None:
            gone.append(row.path)
        else:
            names.add(name)
    return snapshots.items_named(scan, names) if names else [], gone, 0


def build_starred_response(*, db: Database, snapshots: SnapshotService) -> StarredResponse:
    # Keyed as the rows are, so spellings that differ only in case still scan the folder once.
    by_folder: dict[str, list[StarRow]] = defaultdict(list)
    for row in all_star_rows(db):
        by_folder[os.path.normcase(str(row.path.parent))].append(row)

    items: list[GalleryItem] = []
    gone: list[Path] = []
    unavailable = 0
    if by_folder:
        workers = min(_MAX_SCAN_WORKERS, len(by_folder))
        with ThreadPoolExecutor(max_workers=workers) as pool:
            results = pool.map(
                lambda rows: _list_folder(rows[0].path.parent, rows, snapshots=snapshots),
                by_folder.values(),
            )
            for folder_items, folder_gone, folder_unavailable in results:
                items.extend(GalleryItem.model_validate(item) for item in folder_items)
                gone.extend(folder_gone)
                unavailable += folder_unavailable

    if gone:
        logger.debug("Forgetting %d stars whose files are gone", len(gone))
        set_star_times(db, dict.fromkeys(gone))
    return StarredResponse(items=items, unavailable_count=unavailable)
