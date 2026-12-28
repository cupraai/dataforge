"""Where editor drafts have been seen, recorded on save and on folder listing."""

from __future__ import annotations

import os
from collections.abc import Iterable
from pathlib import Path

from dataforge.platform.db import Database


def _key(path: Path) -> str:
    return os.path.normcase(str(path))


def init_video_project_index_table(db: Database) -> None:
    with db.get_connection() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS video_project_drafts (
                key TEXT PRIMARY KEY,
                path TEXT NOT NULL
            )
            """
        )
        conn.commit()


def register_tables(db: Database) -> None:
    db.register_table("video_project_drafts", lambda: init_video_project_index_table(db))


def remember_drafts(db: Database, paths: Iterable[Path]) -> None:
    rows = [(_key(path), str(path)) for path in paths]
    if not rows:
        return
    with db.get_connection() as conn:
        conn.executemany(
            "INSERT INTO video_project_drafts (key, path) VALUES (?, ?)"
            " ON CONFLICT(key) DO UPDATE SET path = excluded.path",
            rows,
        )
        conn.commit()


def forget_draft(db: Database, path: Path) -> None:
    with db.get_connection() as conn:
        conn.execute("DELETE FROM video_project_drafts WHERE key = ?", (_key(path),))
        conn.commit()


def known_draft_paths(db: Database) -> list[Path]:
    with db.get_connection() as conn:
        rows = conn.execute("SELECT path FROM video_project_drafts").fetchall()
    return [Path(row[0]) for row in rows]
