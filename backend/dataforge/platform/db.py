from __future__ import annotations

import os
import sqlite3
import sys
import threading
from collections.abc import Callable, Generator
from contextlib import AbstractContextManager, contextmanager
from pathlib import Path

from dataforge.platform.context import current_service, use_service
from dataforge.platform.data_dir import data_path

DB_PATH_ENV = "DATAFORGE_DB_PATH"
_TEST_RUNNERS = frozenset({"unittest", "pytest"})

type TableInitializer = Callable[[], None]


def _started_by_test_runner() -> bool:
    spec = getattr(sys.modules.get("__main__"), "__spec__", None)
    return spec is not None and spec.name.split(".")[0] in _TEST_RUNNERS


class Database:
    """SQLite database lifecycle, connection tracking, preferences, and schema hooks."""

    def __init__(self, path: Path | None = None) -> None:
        self._path = path
        self._connections: list[sqlite3.Connection] = []
        self._connections_lock = threading.Lock()
        self._tables: dict[str, TableInitializer] = {}
        self._tables_lock = threading.Lock()

    def db_path(self) -> Path:
        if self._path is not None:
            return self._path
        return data_path("app.db", DB_PATH_ENV)

    def register_table(self, name: str, initializer: TableInitializer) -> None:
        """Register a table schema initializer by name (idempotent, preserves order)."""
        with self._tables_lock:
            self._tables[name] = initializer

    def registered_tables(self) -> tuple[str, ...]:
        with self._tables_lock:
            return tuple(self._tables)

    def close_all_connections(self) -> None:
        with self._connections_lock:
            open_connections = list(self._connections)
            self._connections.clear()

        for conn in open_connections:
            conn.close()

    @contextmanager
    def get_connection(self) -> Generator[sqlite3.Connection]:
        # Keeps a test module run on its own away from the user's data.
        if self._path is None and DB_PATH_ENV not in os.environ and _started_by_test_runner():
            raise RuntimeError(
                "Tests must not open the app database; call "
                "testing_fixtures.isolate_test_database() before importing app modules"
            )
        db_path = self.db_path()
        db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(db_path)
        # Per-connection, unlike journal_mode.
        conn.execute("PRAGMA synchronous=NORMAL")
        with self._connections_lock:
            self._connections.append(conn)
        try:
            yield conn
        finally:
            with self._connections_lock:
                if conn in self._connections:
                    self._connections.remove(conn)
            conn.close()

    def init_db(self) -> None:
        with self.get_connection() as conn:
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

        with self._tables_lock:
            initializers = list(self._tables.values())

        # Table hooks use module-level get_connection(); bind this Database while they run.
        with use_service("db", self):
            for initializer in initializers:
                initializer()

    def get_preference(self, key: str) -> str | None:
        with self.get_connection() as conn:
            row = conn.execute(
                "SELECT value FROM preferences WHERE key = ?",
                (key,),
            ).fetchone()
        return row[0] if row else None

    def set_preference(self, key: str, value: str) -> None:
        with self.get_connection() as conn:
            conn.execute(
                """
                INSERT INTO preferences (key, value) VALUES (?, ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value
                """,
                (key, value),
            )
            conn.commit()


def current_db() -> Database:
    return current_service("db", Database)


def get_db_path() -> Path:
    return current_db().db_path()


def register_table(name: str, initializer: TableInitializer) -> None:
    current_db().register_table(name, initializer)


def close_all_connections() -> None:
    current_db().close_all_connections()


def get_connection() -> AbstractContextManager[sqlite3.Connection]:
    return current_db().get_connection()


def init_db() -> None:
    current_db().init_db()


def get_preference(key: str) -> str | None:
    return current_db().get_preference(key)


def set_preference(key: str, value: str) -> None:
    current_db().set_preference(key, value)
