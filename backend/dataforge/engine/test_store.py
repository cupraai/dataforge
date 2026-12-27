from __future__ import annotations

import contextlib
import os
import tempfile
import unittest
from collections.abc import Generator
from pathlib import Path

from dataforge.engine.store import get_job as get_job_from_store
from dataforge.engine.store import get_latest_job_for_folder, init_jobs_table, save_job
from dataforge.platform.db import close_all_connections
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

    def test_keeps_the_start_settings_and_a_steps_paths_out_of_the_summary(self) -> None:
        with tempfile.TemporaryDirectory() as tmp, _database_at(Path(tmp) / "settings.db"):
            init_jobs_table()
            save_job(
                {
                    "id": "step-1",
                    "folder": "C:\\datasets\\sample",
                    "job_type": "find_duplicates",
                    "status": "completed",
                    "created_at": "2026-01-01T00:00:00+00:00",
                    "settings": {"threshold": "exact"},
                    "paths": ["C:\\datasets\\sample\\a.png"],
                }
            )

            full = get_job_from_store("step-1")
            summary = get_latest_job_for_folder("C:\\datasets\\sample")

        assert full is not None and summary is not None
        self.assertEqual(full["settings"], {"threshold": "exact"})
        self.assertEqual(full["paths"], ["C:\\datasets\\sample\\a.png"])
        self.assertEqual(summary["settings"], {"threshold": "exact"})
        self.assertNotIn("paths", summary)

    def test_a_job_without_settings_reads_back_none(self) -> None:
        with tempfile.TemporaryDirectory() as tmp, _database_at(Path(tmp) / "bare.db"):
            init_jobs_table()
            save_job(
                {
                    "id": "bare",
                    "folder": "C:\\datasets\\sample",
                    "job_type": "strip_metadata",
                    "status": "completed",
                    "created_at": "2026-01-01T00:00:00+00:00",
                }
            )
            stored = get_job_from_store("bare")

        assert stored is not None
        self.assertIsNone(stored["settings"])
        self.assertIsNone(stored["paths"])


if __name__ == "__main__":
    unittest.main()
