from __future__ import annotations

import contextlib
import os
import tempfile
import unittest
from collections.abc import Generator
from pathlib import Path

from automation.jobs_store import get_job as get_job_from_store
from automation.jobs_store import init_jobs_table, save_job
from db import close_all_connections
from testing_fixtures import isolate_test_database

isolate_test_database()


@contextlib.contextmanager
def _database_at(db_path: Path) -> Generator[None]:
    previous = os.environ.get("DATAFORGE_DB_PATH")
    os.environ["DATAFORGE_DB_PATH"] = str(db_path)
    close_all_connections()
    try:
        yield
    finally:
        close_all_connections()
        if previous is None:
            os.environ.pop("DATAFORGE_DB_PATH", None)
        else:
            os.environ["DATAFORGE_DB_PATH"] = previous


class JobsStoreTests(unittest.TestCase):
    def test_round_trips_a_running_job(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "round-trip.db"

            with _database_at(db_path):
                init_jobs_table()
                save_job(
                    {
                        "id": "comfy-1",
                        "folder": "C:\\datasets\\sample",
                        "job_type": "comfy_run",
                        "status": "running",
                        "created_at": "2026-01-01T00:00:00+00:00",
                        "workflow": "upscale_2x",
                    }
                )

                stored = get_job_from_store("comfy-1")

            self.assertIsNotNone(stored)
            assert stored is not None
            self.assertEqual(stored["workflow"], "upscale_2x")


if __name__ == "__main__":
    unittest.main()
