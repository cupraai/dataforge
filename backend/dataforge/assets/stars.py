"""Starred media files, kept in SQLite so the Starred gallery can gather them from every folder.

Rows are keyed by the case-folded folder and file name. Renames, moves and deletes made in the app
carry or drop them; a file renamed or deleted outside the app leaves its row behind until the
Starred listing finds the file gone.
"""

from __future__ import annotations

import logging
import os
import sqlite3
from collections.abc import Mapping
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import NamedTuple

from dataforge.platform.db import Database

logger = logging.getLogger(__name__)

_EPOCH = datetime(1970, 1, 1, tzinfo=UTC)
_WHERE_FILE = "WHERE folder_key = ? AND name_key = ?"


class StarRow(NamedTuple):
    path: Path
    starred_us: int


def star_name_key(name: str) -> str:
    """How `folder_star_times` keys a file name."""
    return os.path.normcase(name)


def _keys(media: Path) -> tuple[str, str]:
    return os.path.normcase(str(media.parent)), star_name_key(media.name)


def starred_at_text(starred_us: int | None) -> str | None:
    if starred_us is None:
        return None
    return (_EPOCH + timedelta(microseconds=starred_us)).isoformat()


def starred_us_from_text(text: str) -> int:
    """Raises `ValueError` for text that is not an ISO time."""
    moment = datetime.fromisoformat(text)
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=UTC)
    return (moment - _EPOCH) // timedelta(microseconds=1)


def init_media_stars_table(db: Database) -> None:
    with db.get_connection() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS media_stars (
                folder_key TEXT NOT NULL,
                name_key TEXT NOT NULL,
                path TEXT NOT NULL,
                starred_us INTEGER NOT NULL,
                PRIMARY KEY (folder_key, name_key)
            )
            """
        )
        conn.commit()


def register_tables(db: Database) -> None:
    db.register_table("media_stars", lambda: init_media_stars_table(db))


def folder_star_times(db: Database, folder: Path) -> dict[str, int]:
    """Star times by `star_name_key` of each starred file in `folder`."""
    with db.get_connection() as conn:
        rows = conn.execute(
            "SELECT name_key, starred_us FROM media_stars WHERE folder_key = ?",
            (os.path.normcase(str(folder)),),
        ).fetchall()
    return dict(rows)


def star_time(stars: Mapping[str, int], name: str) -> int | None:
    return stars.get(star_name_key(name))


def all_star_rows(db: Database) -> list[StarRow]:
    with db.get_connection() as conn:
        rows = conn.execute("SELECT path, starred_us FROM media_stars").fetchall()
    return [StarRow(Path(path), starred_us) for path, starred_us in rows]


def set_star_times(db: Database, times: Mapping[Path, int | None]) -> None:
    """Gives each file its star time; `None` takes the star away."""
    with db.get_connection() as conn:
        for media, starred_us in times.items():
            keys = _keys(media)
            if starred_us is None:
                conn.execute(f"DELETE FROM media_stars {_WHERE_FILE}", keys)
            else:
                conn.execute(
                    """
                    INSERT OR REPLACE INTO media_stars (folder_key, name_key, path, starred_us)
                    VALUES (?, ?, ?, ?)
                    """,
                    (*keys, str(media), starred_us),
                )
        conn.commit()


def move_star(db: Database, source: Path, target: Path) -> None:
    """`target` now holds `source`'s file, so it takes `source`'s star or none; best effort."""
    source_keys = _keys(source)
    target_keys = _keys(target)
    try:
        with db.get_connection() as conn:
            if source_keys != target_keys:
                conn.execute(f"DELETE FROM media_stars {_WHERE_FILE}", target_keys)
            # A change of case keeps the keys and only respells the path.
            conn.execute(
                f"UPDATE media_stars SET folder_key = ?, name_key = ?, path = ? {_WHERE_FILE}",
                (*target_keys, str(target), *source_keys),
            )
            conn.commit()
    except sqlite3.Error:
        logger.exception("Failed to carry the star from %s to %s", source, target)


def forget_star(db: Database, media: Path) -> int | None:
    """The star time the file had; best effort, so a delete never fails on it."""
    try:
        with db.get_connection() as conn:
            row = conn.execute(
                f"DELETE FROM media_stars {_WHERE_FILE} RETURNING starred_us", _keys(media)
            ).fetchone()
            conn.commit()
    except sqlite3.Error:
        logger.exception("Failed to drop the star of %s", media)
        return None
    return None if row is None else row[0]


def restore_star(db: Database, media: Path, starred_us: int) -> None:
    """Best effort: an undone delete is worth more than its star."""
    try:
        set_star_times(db, {media: starred_us})
    except sqlite3.Error:
        logger.exception("Failed to restore the star of %s", media)
