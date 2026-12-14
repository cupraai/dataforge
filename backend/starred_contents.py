"""The Starred gallery's listing: starred media gathered from every folder that holds some."""

from __future__ import annotations

import logging
import os
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from folder_scan import scan_folder
from media_listing import media_items_named
from media_stars import StarRow, all_star_rows, set_star_times, star_name_key
from schemas import GalleryItem, StarredResponse

logger = logging.getLogger(__name__)

#: Each folder is scanned whole, and a dead network drive holds its worker until it times out.
_MAX_SCAN_WORKERS = 8


def _folder_is_gone(folder: Path) -> bool:
    """A missing folder on a reachable drive was deleted; an unplugged drive may come back."""
    try:
        return not folder.exists() and Path(folder.anchor).exists()
    except OSError:
        return False


def _list_folder(folder: Path, rows: list[StarRow]) -> tuple[list[dict], list[Path], int]:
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
    return media_items_named(scan, names) if names else [], gone, 0


def build_starred_response() -> StarredResponse:
    # Keyed as the rows are, so spellings that differ only in case still scan the folder once.
    by_folder: dict[str, list[StarRow]] = defaultdict(list)
    for row in all_star_rows():
        by_folder[os.path.normcase(str(row.path.parent))].append(row)

    items: list[GalleryItem] = []
    gone: list[Path] = []
    unavailable = 0
    if by_folder:
        workers = min(_MAX_SCAN_WORKERS, len(by_folder))
        with ThreadPoolExecutor(max_workers=workers) as pool:
            results = pool.map(
                lambda rows: _list_folder(rows[0].path.parent, rows), by_folder.values()
            )
            for folder_items, folder_gone, folder_unavailable in results:
                items.extend(GalleryItem.model_validate(item) for item in folder_items)
                gone.extend(folder_gone)
                unavailable += folder_unavailable

    if gone:
        logger.debug("Forgetting %d stars whose files are gone", len(gone))
        set_star_times(dict.fromkeys(gone))
    return StarredResponse(items=items, unavailable_count=unavailable)
