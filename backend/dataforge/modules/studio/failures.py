"""Why a prompt's last render made nothing, until it is rendered again."""

from __future__ import annotations

from dataforge.assets.project_files import now_iso
from dataforge.modules.studio.wire import StudioFailure
from dataforge.platform.db import Database

_TABLE = "studio_failures"


def _create_table(db: Database) -> None:
    with db.get_connection() as conn:
        conn.execute(
            f"""
            CREATE TABLE IF NOT EXISTS {_TABLE} (
                project_id TEXT NOT NULL,
                prompt_id TEXT NOT NULL,
                message TEXT NOT NULL,
                failed_at TEXT NOT NULL,
                PRIMARY KEY (project_id, prompt_id)
            )
            """
        )
        conn.commit()


def register_tables(db: Database) -> None:
    db.register_table(_TABLE, lambda: _create_table(db))


def record_failure(db: Database, project_id: str, prompt_id: str, message: str) -> None:
    with db.get_connection() as conn:
        conn.execute(
            f"INSERT OR REPLACE INTO {_TABLE} (project_id, prompt_id, message, failed_at)"
            " VALUES (?, ?, ?, ?)",
            (project_id, prompt_id, message, now_iso()),
        )
        conn.commit()


def forget_failure(db: Database, project_id: str, prompt_id: str) -> None:
    with db.get_connection() as conn:
        conn.execute(
            f"DELETE FROM {_TABLE} WHERE project_id = ? AND prompt_id = ?", (project_id, prompt_id)
        )
        conn.commit()


def list_failures(db: Database, project_id: str) -> list[StudioFailure]:
    with db.get_connection() as conn:
        rows = conn.execute(
            f"SELECT prompt_id, message, failed_at FROM {_TABLE} WHERE project_id = ?",
            (project_id,),
        ).fetchall()
    return [
        StudioFailure(prompt_id=prompt_id, message=message, failed_at=failed_at)
        for prompt_id, message, failed_at in rows
    ]
