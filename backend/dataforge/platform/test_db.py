from __future__ import annotations

import os
import sys
import tempfile
import unittest
from importlib.machinery import ModuleSpec
from pathlib import Path
from unittest.mock import Mock, patch

from testing_fixtures import isolate_test_database

isolate_test_database()

from dataforge.platform import db


def _open_as(main_module: str | None, *, isolated: bool) -> None:
    """Open a connection as a process started with ``python -m <main_module>`` would."""
    spec = ModuleSpec(main_module, None) if main_module else None
    refused = Mock(connect=Mock(side_effect=AssertionError("reached the database")))
    with (
        patch.dict(os.environ),
        patch.object(sys.modules["__main__"], "__spec__", spec),
        patch.object(db, "sqlite3", refused),
    ):
        if not isolated:
            os.environ.pop(db.DB_PATH_ENV, None)
        with db.Database().get_connection():
            pass


class TestRunnerGuardTests(unittest.TestCase):
    def test_a_test_runner_cannot_open_the_app_database(self) -> None:
        for runner in ("unittest.__main__", "pytest.__main__"):
            with (
                self.subTest(runner=runner),
                self.assertRaisesRegex(RuntimeError, "isolate_test_database"),
            ):
                _open_as(runner, isolated=False)

    def test_the_app_opens_its_database(self) -> None:
        for main_module in ("uvicorn.__main__", None):
            with (
                self.subTest(main_module=main_module),
                self.assertRaisesRegex(AssertionError, "reached the database"),
            ):
                _open_as(main_module, isolated=False)

    def test_an_isolated_test_run_opens_its_own_database(self) -> None:
        with self.assertRaisesRegex(AssertionError, "reached the database"):
            _open_as("unittest.__main__", isolated=True)


class DatabaseRegistrationTests(unittest.TestCase):
    def test_init_db_runs_registered_table_hooks_in_order(self) -> None:
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        database = db.Database(path=Path(tmp) / "custom.db")
        order: list[str] = []

        def create_first() -> None:
            order.append("first")
            with database.get_connection() as conn:
                conn.execute("CREATE TABLE IF NOT EXISTS sample_first (id TEXT PRIMARY KEY)")
                conn.commit()

        def create_second() -> None:
            order.append("second")
            with database.get_connection() as conn:
                conn.execute("CREATE TABLE IF NOT EXISTS sample_second (id TEXT PRIMARY KEY)")
                conn.commit()

        database.register_table("first", create_first)
        database.register_table("second", create_second)
        # Re-registering the same name stays idempotent and keeps the order.
        database.register_table("first", create_first)

        self.assertEqual(database.registered_tables(), ("first", "second"))
        database.init_db()
        self.assertEqual(order, ["first", "second"])

        with database.get_connection() as conn:
            tables = {
                row[0]
                for row in conn.execute(
                    "SELECT name FROM sqlite_master WHERE type = 'table'"
                ).fetchall()
            }
        self.assertEqual(tables, {"preferences", "sample_first", "sample_second"})
        database.close_all_connections()


class DatabaseConnectionReuseTests(unittest.TestCase):
    def test_reuses_one_connection_per_thread_and_reopens_after_close_all(self) -> None:
        import sqlite3
        import threading

        real_connect = sqlite3.connect
        connect_calls = 0

        def counting_connect(*args, **kwargs):
            nonlocal connect_calls
            connect_calls += 1
            return real_connect(*args, **kwargs)

        tmp = self.enterContext(tempfile.TemporaryDirectory())
        database = db.Database(path=Path(tmp) / "reuse.db")
        self.addCleanup(database.close_all_connections)
        with patch.object(db.sqlite3, "connect", side_effect=counting_connect):
            database.init_db()
            for index in range(5):
                database.set_preference(f"k{index}", f"v{index}")
                self.assertEqual(database.get_preference(f"k{index}"), f"v{index}")
            self.assertEqual(connect_calls, 1)

            worker_values: list[str | None] = []

            def read_on_worker() -> None:
                worker_values.append(database.get_preference("k0"))
                worker_values.append(database.get_preference("k4"))

            worker = threading.Thread(target=read_on_worker)
            worker.start()
            worker.join()
            self.assertEqual(worker_values, ["v0", "v4"])
            self.assertEqual(connect_calls, 2)

            database.close_all_connections()
            self.assertEqual(database.get_preference("k2"), "v2")
            self.assertEqual(connect_calls, 3)

    def test_nested_context_and_rollback_on_outer_exception(self) -> None:
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        database = db.Database(path=Path(tmp) / "nested.db")
        self.addCleanup(database.close_all_connections)
        database.init_db()

        with database.get_connection() as outer:
            outer.execute("INSERT INTO preferences (key, value) VALUES ('a', '1')")
            with database.get_connection() as inner:
                self.assertIs(inner, outer)
                inner.execute("INSERT INTO preferences (key, value) VALUES ('b', '2')")
            outer.commit()

        self.assertEqual(database.get_preference("a"), "1")
        self.assertEqual(database.get_preference("b"), "2")

        with self.assertRaisesRegex(RuntimeError, "boom"):
            with database.get_connection() as conn:
                conn.execute("INSERT INTO preferences (key, value) VALUES ('c', '3')")
                self.assertTrue(conn.in_transaction)
                raise RuntimeError("boom")

        self.assertIsNone(database.get_preference("c"))

    def test_worker_thread_exit_closes_and_removes_connection(self) -> None:
        import gc
        import sqlite3
        import threading

        tmp = self.enterContext(tempfile.TemporaryDirectory())
        database = db.Database(path=Path(tmp) / "worker.db")
        self.addCleanup(database.close_all_connections)
        database.init_db()
        worker_conn: list[sqlite3.Connection] = []

        def run_worker() -> None:
            with database.get_connection() as conn:
                conn.execute("SELECT 1").fetchone()
                worker_conn.append(conn)

        worker = threading.Thread(target=run_worker)
        worker.start()
        worker.join()
        gc.collect()

        self.assertEqual(len(worker_conn), 1)
        self.assertEqual(len(database._connections), 1)
        self.assertNotIn(worker_conn[0], database._connections.values())
        with self.assertRaises(sqlite3.ProgrammingError):
            worker_conn[0].execute("SELECT 1")


if __name__ == "__main__":
    unittest.main()
