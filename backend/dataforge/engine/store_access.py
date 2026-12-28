"""Cohesive SQLite store access wrapper for :class:`JobManager`."""

from __future__ import annotations

from collections.abc import Sequence

from dataforge.engine import store as jobs_store
from dataforge.engine.model import Job
from dataforge.engine.wire import JobHistoryStatus, JobType
from dataforge.platform.db import Database
from dataforge.platform.revisions import RevisionCounter


class JobStoreAccess:
    """Wraps ``dataforge.engine.store`` behind one object owned by the engine."""

    def __init__(self, *, db: Database, revisions: RevisionCounter) -> None:
        self._db = db
        self._revisions = revisions

    def recover_stale_jobs(self) -> list[dict[str, object]]:
        recovered: list[dict[str, object]] = []
        for job_id in jobs_store.recover_stale_jobs(self._db, self._revisions):
            stored = jobs_store.get_job(self._db, job_id)
            if stored is not None:
                recovered.append(stored)
        return recovered

    def get_raw(self, job_id: str) -> dict[str, object] | None:
        return jobs_store.get_job(self._db, job_id)

    def get_job(self, job_id: str) -> Job | None:
        stored = jobs_store.get_job(self._db, job_id)
        return Job.from_dict(stored) if stored is not None else None

    def get_job_results(self, job_id: str) -> list[dict[str, object]] | None:
        stored = jobs_store.get_job(self._db, job_id)
        if stored is None:
            return None
        results = stored.get("results")
        return list(results) if isinstance(results, list) else []

    def list_raw(
        self,
        *,
        limit: int = 100,
        offset: int = 0,
        job_types: Sequence[str] | None = None,
        status: JobHistoryStatus | None = None,
        folder: str | None = None,
    ) -> list[dict[str, object]]:
        return jobs_store.list_jobs(
            self._db,
            limit=limit,
            offset=offset,
            job_types=job_types,
            status=status,
            folder=folder,
        )

    def list_workflow_run_jobs(self, run_id: str) -> list[Job]:
        return [
            Job.from_dict(stored) for stored in jobs_store.list_workflow_run_jobs(self._db, run_id)
        ]

    def get_latest_raw_for_folder(
        self, folder: str, *, job_type: JobType | None = None
    ) -> dict[str, object] | None:
        return jobs_store.get_latest_job_for_folder(self._db, folder, job_type=job_type)

    def get_active_job_for_folder(
        self, folder: str, *, job_type: JobType | None = None
    ) -> Job | None:
        stored = jobs_store.get_active_job_for_folder(self._db, folder, job_type=job_type)
        return Job.from_dict(stored) if stored is not None else None

    def save_job(self, snapshot: dict[str, object]) -> None:
        jobs_store.save_job(self._db, snapshot)

    def delete_job(self, job_id: str) -> bool:
        return jobs_store.delete_job(self._db, job_id)

    def prune_finished_jobs(self, days: int) -> list[str]:
        return jobs_store.prune_finished_jobs(self._db, days)

    def delete_all_jobs(self) -> list[str]:
        return jobs_store.delete_all_jobs(self._db)

    def save_job_undo(self, job_id: str, records: list[dict[str, object]]) -> None:
        jobs_store.save_job_undo(self._db, job_id, records)

    def take_job_undo(self, job_id: str) -> list[dict[str, object]] | None:
        return jobs_store.take_job_undo(self._db, job_id)
