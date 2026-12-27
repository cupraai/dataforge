import os
import sqlite3
import sys
import threading
from contextlib import contextmanager
from pathlib import Path

from dataforge.platform.data_dir import data_path

DB_PATH_ENV = "DATAFORGE_DB_PATH"
_TEST_RUNNERS = frozenset({"unittest", "pytest"})

_connections: list[sqlite3.Connection] = []
_connections_lock = threading.Lock()


def get_db_path() -> Path:
    return data_path("app.db", DB_PATH_ENV)


def _started_by_test_runner() -> bool:
    spec = getattr(sys.modules.get("__main__"), "__spec__", None)
    return spec is not None and spec.name.split(".")[0] in _TEST_RUNNERS


def close_all_connections() -> None:
    with _connections_lock:
        open_connections = list(_connections)
        _connections.clear()

    for conn in open_connections:
        conn.close()


@contextmanager
def get_connection():
    # Keeps a test module run on its own away from the user's data.
    if DB_PATH_ENV not in os.environ and _started_by_test_runner():
        raise RuntimeError(
            "Tests must not open the app database; call "
            "testing_fixtures.isolate_test_database() before importing app modules"
        )
    db_path = get_db_path()
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path)
    # Per-connection, unlike journal_mode.
    conn.execute("PRAGMA synchronous=NORMAL")
    with _connections_lock:
        _connections.append(conn)
    try:
        yield conn
    finally:
        with _connections_lock:
            if conn in _connections:
                _connections.remove(conn)
        conn.close()


def init_db() -> None:
    with get_connection() as conn:
        # WAL lets the UI read while a job writes; stored in the file.
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS preferences (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )
            """
        )
        conn.commit()

    from dataforge.assets.stars import init_media_stars_table
    from dataforge.engine.notifications_store import init_notifications_table
    from dataforge.engine.store import init_jobs_table
    from dataforge.library.colors import init_media_colors_table
    from dataforge.modules.timeline.grades import init_video_project_grades_table
    from dataforge.modules.timeline.index import init_video_project_index_table
    from dataforge.modules.timeline.versions import init_video_project_versions_table
    from dataforge.platform.settings import load_saved_settings

    init_jobs_table()
    init_media_colors_table()
    init_media_stars_table()
    init_notifications_table()
    init_video_project_versions_table()
    init_video_project_grades_table()
    init_video_project_index_table()
    load_saved_settings()


def get_preference(key: str) -> str | None:
    with get_connection() as conn:
        row = conn.execute(
            "SELECT value FROM preferences WHERE key = ?",
            (key,),
        ).fetchone()
    return row[0] if row else None


def set_preference(key: str, value: str) -> None:
    with get_connection() as conn:
        conn.execute(
            """
            INSERT INTO preferences (key, value) VALUES (?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value
            """,
            (key, value),
        )
        conn.commit()
