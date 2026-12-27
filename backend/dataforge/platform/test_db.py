from __future__ import annotations

import os
import sys
import unittest
from importlib.machinery import ModuleSpec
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
        with db.get_connection():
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


if __name__ == "__main__":
    unittest.main()
