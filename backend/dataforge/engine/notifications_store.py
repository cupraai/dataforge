"""Only the newest rows are kept."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from dataforge.platform.db import Database

#: Older rows are dropped on write.
MAX_NOTIFICATIONS = 50

# CREATE, SELECT and INSERT are derived from this.
_NOTIFICATION_SCHEMA: tuple[tuple[str, str], ...] = (
    ("id", "TEXT PRIMARY KEY"),
    ("message", "TEXT NOT NULL"),
    ("variant", "TEXT NOT NULL DEFAULT 'success'"),
    ("source", "TEXT NOT NULL DEFAULT 'client'"),
    ("job_id", "TEXT"),
    ("count", "INTEGER NOT NULL DEFAULT 1"),
    ("created_at", "TEXT NOT NULL"),
    ("read_at", "TEXT"),
)

_COLUMN_NAMES = tuple(name for name, _ in _NOTIFICATION_SCHEMA)
_COLUMNS = ", ".join(_COLUMN_NAMES)
_PLACEHOLDERS = ", ".join("?" for _ in _COLUMN_NAMES)

#: rowid breaks ties inside the same microsecond.
_NEWEST_FIRST = "ORDER BY created_at DESC, rowid DESC"


def init_notifications_table(db: Database) -> None:
    columns = ", ".join(f"{name} {definition}" for name, definition in _NOTIFICATION_SCHEMA)
    with db.get_connection() as conn:
        conn.execute(f"CREATE TABLE IF NOT EXISTS notifications ({columns})")
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at DESC)"
        )
        conn.commit()


def register_tables(db: Database) -> None:
    db.register_table("notifications", lambda: init_notifications_table(db))


def _row_to_dict(row: tuple[object, ...]) -> dict[str, object]:
    return dict(zip(_COLUMN_NAMES, row, strict=True))


def _collapses_into(row: tuple[object, ...], message: str, variant: str, source: str) -> bool:
    stored = _row_to_dict(row)
    return (
        stored["message"] == message and stored["variant"] == variant and stored["source"] == source
    )


def insert_notification(
    db: Database,
    *,
    message: str,
    variant: str,
    source: str,
    job_id: str | None = None,
) -> dict[str, object]:
    """Collapses an immediate repeat and trims to the newest 50."""
    now = datetime.now(tz=UTC).isoformat()

    with db.get_connection() as conn:
        # Acquire the write lock upfront so concurrent inserts wait instead of failing SQLITE_BUSY.
        conn.execute("BEGIN IMMEDIATE")
        try:
            newest = conn.execute(
                f"SELECT {_COLUMNS} FROM notifications {_NEWEST_FIRST} LIMIT 1"
            ).fetchone()

            if newest is not None and _collapses_into(newest, message, variant, source):
                row_id = str(newest[0])
                conn.execute(
                    "UPDATE notifications SET count = count + 1, created_at = ?, read_at = NULL"
                    " WHERE id = ?",
                    (now, row_id),
                )
            else:
                row_id = uuid.uuid4().hex
                conn.execute(
                    f"INSERT INTO notifications ({_COLUMNS}) VALUES ({_PLACEHOLDERS})",
                    (row_id, message, variant, source, job_id, 1, now, None),
                )
                conn.execute(
                    f"DELETE FROM notifications WHERE id NOT IN"
                    f" (SELECT id FROM notifications {_NEWEST_FIRST} LIMIT ?)",
                    (MAX_NOTIFICATIONS,),
                )

            row = conn.execute(
                f"SELECT {_COLUMNS} FROM notifications WHERE id = ?", (row_id,)
            ).fetchone()
            conn.commit()
        except Exception:
            conn.rollback()
            raise

    return _row_to_dict(row)


def list_notifications(db: Database) -> list[dict[str, object]]:
    with db.get_connection() as conn:
        rows = conn.execute(
            f"SELECT {_COLUMNS} FROM notifications {_NEWEST_FIRST} LIMIT ?",
            (MAX_NOTIFICATIONS,),
        ).fetchall()
    return [_row_to_dict(row) for row in rows]


def mark_all_read(db: Database) -> None:
    now = datetime.now(tz=UTC).isoformat()
    with db.get_connection() as conn:
        conn.execute("UPDATE notifications SET read_at = ? WHERE read_at IS NULL", (now,))
        conn.commit()


def prune_notifications(db: Database, days: int) -> int:
    with db.get_connection() as conn:
        cursor = conn.execute(
            "DELETE FROM notifications WHERE julianday(created_at) < julianday('now', ?)",
            (f"-{days} days",),
        )
        conn.commit()
    return cursor.rowcount


def delete_all_notifications(db: Database) -> int:
    with db.get_connection() as conn:
        cursor = conn.execute("DELETE FROM notifications")
        conn.commit()
    return cursor.rowcount
