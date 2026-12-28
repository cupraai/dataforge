"""Each file's average colour, learned from its thumbnail and listed as the card's placeholder.

Rows are keyed by file name and only listed while the file's stat matches.
"""

from __future__ import annotations

import logging
import os
import sqlite3
import threading
from collections import OrderedDict
from collections.abc import Iterable
from pathlib import Path
from typing import NamedTuple

from PIL import Image, UnidentifiedImageError

from dataforge.assets.constants import AUDIO_EXTENSIONS
from dataforge.platform.context import current_service
from dataforge.platform.db import Database, get_connection

logger = logging.getLogger(__name__)

#: Files whose colour this process already stored, so a scroll back costs no decode or write.
_MAX_REMEMBERED = 50_000


def folder_key(folder: Path) -> str:
    """Case-folded like the OS compares paths."""
    return os.path.normcase(str(folder))


class ColorRow(NamedTuple):
    mtime_ns: int
    size: int
    color: str


def init_media_colors_table(db: Database | None = None) -> None:
    conn_ctx = db.get_connection() if db is not None else get_connection()
    with conn_ctx as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS media_colors (
                folder TEXT NOT NULL,
                name TEXT NOT NULL,
                mtime_ns INTEGER NOT NULL,
                size INTEGER NOT NULL,
                color TEXT NOT NULL,
                PRIMARY KEY (folder, name)
            )
            """
        )
        conn.commit()


def register_tables(db: Database) -> None:
    db.register_table("media_colors", lambda: init_media_colors_table(db))


def average_color(image_path: Path) -> str:
    """``#rrggbb``; raises ``OSError`` or ``UnidentifiedImageError`` for an unreadable image."""
    with Image.open(image_path) as image:
        red, green, blue = image.convert("RGB").resize((1, 1), Image.Resampling.BOX).tobytes()
    return f"#{red:02x}{green:02x}{blue:02x}"


class MediaColorStore:
    """Owns the bounded in-memory set of files whose placeholder colour is already persisted."""

    def __init__(
        self, *, db: Database | None = None, max_remembered: int = _MAX_REMEMBERED
    ) -> None:
        self._db = db
        self._max_remembered = max_remembered
        self._remembered: OrderedDict[tuple[str, int, int], None] = OrderedDict()
        self._lock = threading.Lock()

    def _active_conn(self):
        return self._db.get_connection() if self._db is not None else get_connection()

    def folder_color_rows(self, folder: Path) -> dict[str, ColorRow]:
        with self._active_conn() as conn:
            rows = conn.execute(
                "SELECT name, mtime_ns, size, color FROM media_colors WHERE folder = ?",
                (folder_key(folder),),
            ).fetchall()
        return {row[0]: ColorRow(*row[1:]) for row in rows}

    def forget_media_colors(self, folder: Path, names: Iterable[str]) -> None:
        key = folder_key(folder)
        with self._active_conn() as conn:
            conn.executemany(
                "DELETE FROM media_colors WHERE folder = ? AND name = ?",
                [(key, name) for name in names],
            )
            conn.commit()

    def remember_thumbnail_color(self, source: Path, thumbnail: Path) -> None:
        """Best effort: a placeholder is never worth failing the thumbnail it rides on."""
        # An audio thumbnail is a drawn waveform, so its average says nothing about the file.
        if source.suffix.lower() in AUDIO_EXTENSIONS:
            return
        try:
            stat = source.stat()
            key = (str(source), stat.st_mtime_ns, stat.st_size)
            with self._lock:
                if key in self._remembered:
                    self._remembered.move_to_end(key)
                    return

            color = average_color(thumbnail)
            with self._active_conn() as conn:
                conn.execute(
                    """
                    INSERT INTO media_colors (folder, name, mtime_ns, size, color)
                    VALUES (?, ?, ?, ?, ?)
                    ON CONFLICT(folder, name) DO UPDATE SET
                        mtime_ns = excluded.mtime_ns,
                        size = excluded.size,
                        color = excluded.color
                    """,
                    (folder_key(source.parent), source.name, stat.st_mtime_ns, stat.st_size, color),
                )
                conn.commit()
        except OSError, sqlite3.Error, UnidentifiedImageError, ValueError:
            logger.debug("No placeholder colour for %s", source, exc_info=True)
            return

        with self._lock:
            self._remembered[key] = None
            while len(self._remembered) > self._max_remembered:
                self._remembered.popitem(last=False)


_default_colors: MediaColorStore | None = None


def set_default_colors(store: MediaColorStore | None) -> None:
    global _default_colors
    _default_colors = store


def _fallback_colors() -> MediaColorStore:
    global _default_colors
    if _default_colors is None:
        _default_colors = MediaColorStore()
    return _default_colors


def current_colors() -> MediaColorStore:
    """Return the active :class:`MediaColorStore` (from context, else lazy default)."""
    return current_service("colors", _fallback_colors)


def folder_color_rows(folder: Path) -> dict[str, ColorRow]:
    return current_colors().folder_color_rows(folder)


def forget_media_colors(folder: Path, names: Iterable[str]) -> None:
    current_colors().forget_media_colors(folder, names)


def remember_thumbnail_color(source: Path, thumbnail: Path) -> None:
    current_colors().remember_thumbnail_color(source, thumbnail)
