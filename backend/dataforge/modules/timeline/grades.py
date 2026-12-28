"""Named color grades in the app database, shared by every project."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from dataforge.modules.editing.wire import ColorAdjust
from dataforge.modules.timeline.wire import VideoProjectGrade
from dataforge.platform.db import Database


def init_video_project_grades_table(db: Database) -> None:
    with db.get_connection() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS video_project_grades (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL UNIQUE COLLATE NOCASE,
                adjust TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )
        conn.commit()


def register_tables(db: Database) -> None:
    db.register_table("video_project_grades", lambda: init_video_project_grades_table(db))


def _grade(row: tuple) -> VideoProjectGrade:
    grade_id, name, adjust, created_at = row
    return VideoProjectGrade(
        id=grade_id,
        name=name,
        adjust=ColorAdjust.model_validate_json(adjust),
        created_at=created_at,
    )


def list_grades(db: Database) -> list[VideoProjectGrade]:
    with db.get_connection() as conn:
        rows = conn.execute(
            "SELECT id, name, adjust, created_at FROM video_project_grades"
            " ORDER BY name COLLATE NOCASE"
        ).fetchall()
    return [_grade(row) for row in rows]


def save_grade(db: Database, name: str, adjust: ColorAdjust) -> VideoProjectGrade:
    """A taken name, in any case, is replaced and keeps its id."""
    stamp = datetime.now(tz=UTC).isoformat()
    with db.get_connection() as conn:
        conn.execute(
            "INSERT INTO video_project_grades (id, name, adjust, created_at) VALUES (?, ?, ?, ?)"
            " ON CONFLICT(name) DO UPDATE SET name = excluded.name, adjust = excluded.adjust,"
            " created_at = excluded.created_at",
            (uuid.uuid4().hex, name, adjust.model_dump_json(), stamp),
        )
        row = conn.execute(
            "SELECT id, name, adjust, created_at FROM video_project_grades WHERE name = ?",
            (name,),
        ).fetchone()
        conn.commit()
    return _grade(row)


def delete_grade(db: Database, grade_id: str) -> bool:
    with db.get_connection() as conn:
        deleted = conn.execute(
            "DELETE FROM video_project_grades WHERE id = ?", (grade_id,)
        ).rowcount
        conn.commit()
    return deleted > 0
