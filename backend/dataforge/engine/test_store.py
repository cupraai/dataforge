from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from dataforge.engine.model import Job
from dataforge.engine.store import get_job as get_job_from_store
from dataforge.engine.store import (
    get_latest_job_for_folder,
    init_jobs_table,
    recover_stale_jobs,
    save_job,
)
from dataforge.platform.db import Database
from dataforge.platform.revisions import RevisionCounter
from testing_fixtures import isolate_test_database

isolate_test_database()


def _temp_db(path: Path) -> Database:
    db = Database(path=path)
    init_jobs_table(db)
    return db


class JobsStoreTests(unittest.TestCase):
    def test_round_trips_a_running_job(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db = _temp_db(Path(tmp) / "round-trip.db")
            self.addCleanup(db.close_all_connections)
            save_job(
                db,
                {
                    "id": "comfy-1",
                    "folder": "C:\\datasets\\sample",
                    "job_type": "comfy_run",
                    "status": "running",
                    "created_at": "2026-01-01T00:00:00+00:00",
                    "workflow": "upscale_2x",
                },
            )

            stored = get_job_from_store(db, "comfy-1")

            self.assertIsNotNone(stored)
            assert stored is not None
            self.assertEqual(stored["workflow"], "upscale_2x")

    def test_keeps_the_start_settings_and_a_steps_paths_out_of_the_summary(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db = _temp_db(Path(tmp) / "settings.db")
            self.addCleanup(db.close_all_connections)
            save_job(
                db,
                {
                    "id": "step-1",
                    "folder": "C:\\datasets\\sample",
                    "job_type": "find_duplicates",
                    "status": "completed",
                    "created_at": "2026-01-01T00:00:00+00:00",
                    "settings": {"threshold": "exact"},
                    "paths": ["C:\\datasets\\sample\\a.png"],
                },
            )

            full = get_job_from_store(db, "step-1")
            summary = get_latest_job_for_folder(db, "C:\\datasets\\sample")

        assert full is not None and summary is not None
        self.assertEqual(full["settings"], {"threshold": "exact"})
        self.assertEqual(full["paths"], ["C:\\datasets\\sample\\a.png"])
        self.assertEqual(summary["settings"], {"threshold": "exact"})
        self.assertNotIn("paths", summary)

    def test_a_job_without_settings_reads_back_none(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db = _temp_db(Path(tmp) / "bare.db")
            self.addCleanup(db.close_all_connections)
            save_job(
                db,
                {
                    "id": "bare",
                    "folder": "C:\\datasets\\sample",
                    "job_type": "strip_metadata",
                    "status": "completed",
                    "created_at": "2026-01-01T00:00:00+00:00",
                },
            )
            stored = get_job_from_store(db, "bare")

        assert stored is not None
        self.assertIsNone(stored["settings"])
        self.assertIsNone(stored["paths"])

    def test_persists_verdict_warning_and_lets_next_start_across_reload(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db = _temp_db(Path(tmp) / "verdict.db")
            self.addCleanup(db.close_all_connections)
            save_job(
                db,
                {
                    "id": "warn-1",
                    "folder": "C:\\datasets\\sample",
                    "job_type": "strip_metadata",
                    "status": "completed",
                    "created_at": "2026-01-01T00:00:00+00:00",
                    "warning": "2 files were skipped.",
                    "lets_next_start": False,
                },
            )
            save_job(
                db,
                {
                    "id": "stale-1",
                    "folder": "C:\\datasets\\sample",
                    "job_type": "strip_metadata",
                    "status": "running",
                    "created_at": "2026-01-01T00:00:01+00:00",
                },
            )
            recovered_ids = recover_stale_jobs(db, RevisionCounter())
            warn_row = get_job_from_store(db, "warn-1")
            summary = get_latest_job_for_folder(
                db, "C:\\datasets\\sample", job_type="strip_metadata"
            )
            stale_row = get_job_from_store(db, "stale-1")

        self.assertEqual(recovered_ids, ["stale-1"])
        assert warn_row is not None and stale_row is not None and summary is not None
        reloaded = Job.from_dict(warn_row)
        self.assertEqual(reloaded.warning, "2 files were skipped.")
        self.assertIs(reloaded.lets_next_start, False)
        self.assertIs(reloaded.derived_lets_next_start(), False)

        reloaded_stale = Job.from_dict(stale_row)
        self.assertEqual(reloaded_stale.status, "interrupted")
        self.assertIsNone(reloaded_stale.warning)
        self.assertIs(reloaded_stale.lets_next_start, False)


if __name__ == "__main__":
    unittest.main()
