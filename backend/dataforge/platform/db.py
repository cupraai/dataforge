from __future__ import annotations

import os
import sqlite3
import sys
import threading
import weakref
from collections.abc import Callable, Generator
from contextlib import contextmanager
from pathlib import Path

from dataforge.platform.data_dir import data_path

DB_PATH_ENV = "DATAFORGE_DB_PATH"
_TEST_RUNNERS = frozenset({"unittest", "pytest"})

type TableInitializer = Callable[[], None]


def _started_by_test_runner() -> bool:
    spec = getattr(sys.modules.get("__main__"), "__spec__", None)
    return spec is not None and spec.name.split(".")[0] in _TEST_RUNNERS


class _ThreadConnSentinel:
    """Cleared with ``threading.local()`` when its owning worker thread exits."""


def _close_if_current(
    connections: dict[int, sqlite3.Connection],
    lock: threading.Lock,
    tid: int,
    conn: sqlite3.Connection,
) -> None:
    with lock:
        if connections.get(tid) is not conn:
            return
        del connections[tid]
    conn.close()


class Database:
    """SQLite database lifecycle, connection tracking, preferences, and schema hooks."""

    def __init__(self, path: Path | None = None) -> None:
        self._path = path
        self._connections: dict[int, sqlite3.Connection] = {}
        self._connections_lock = threading.Lock()
        self._local = threading.local()
        self._tables: dict[str, TableInitializer] = {}
        self._tables_lock = threading.Lock()
        self._prefs_lock = threading.Lock()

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
            open_connections = list(self._connections.values())
            self._connections.clear()

        for conn in open_connections:
            conn.close()

    def _thread_connection(self, db_path: Path) -> sqlite3.Connection:
        tid = threading.get_ident()
        cached_conn: sqlite3.Connection | None = getattr(self._local, "conn", None)
        cached_path: Path | None = getattr(self._local, "path", None)
        if cached_conn is not None and cached_path == db_path:
            with self._connections_lock:
                if self._connections.get(tid) is cached_conn:
                    return cached_conn

        stale: sqlite3.Connection | None = None
        if cached_conn is not None:
            with self._connections_lock:
                if self._connections.get(tid) is cached_conn:
                    stale = self._connections.pop(tid)
        if stale is not None:
            stale.close()

        db_path.parent.mkdir(parents=True, exist_ok=True)
        # Allow close_all_connections() to close idle worker-thread connections during teardown;
        # each active thread still uses only its own thread-local connection.
        conn = sqlite3.connect(db_path, check_same_thread=False)
        # Per-connection, unlike journal_mode.
        conn.execute("PRAGMA synchronous=NORMAL")
        replaced: sqlite3.Connection | None = None
        with self._connections_lock:
            existing = self._connections.get(tid)
            if existing is not None and existing is not conn:
                replaced = existing
            self._connections[tid] = conn
        if replaced is not None:
            replaced.close()
        sentinel = _ThreadConnSentinel()
        weakref.finalize(
            sentinel, _close_if_current, self._connections, self._connections_lock, tid, conn
        )
        self._local.conn = conn
        self._local.path = db_path
        self._local.sentinel = sentinel
        return conn

    @contextmanager
    def get_connection(self) -> Generator[sqlite3.Connection]:
        # Keeps a test module run on its own away from the user's data.
        if self._path is None and DB_PATH_ENV not in os.environ and _started_by_test_runner():
            raise RuntimeError(
                "Tests must not open the app database; call "
                "testing_fixtures.isolate_test_database() before importing app modules"
            )
        db_path = self.db_path()
        conn = self._thread_connection(db_path)
        depth: int = getattr(self._local, "depth", 0)
        self._local.depth = depth + 1
        try:
            yield conn
        except BaseException:
            if depth == 0 and conn.in_transaction:
                conn.rollback()
            raise
        finally:
            self._local.depth = depth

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

        for initializer in initializers:
            initializer()

    @property
    def prefs_lock(self) -> threading.Lock:
        return self._prefs_lock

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
