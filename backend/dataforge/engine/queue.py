"""Per-folder FIFO job queues and queue-advancement rules.

Every mutating method on :class:`FolderQueue` expects the caller to hold ``JobManager._lock``.
"""

from __future__ import annotations

from collections.abc import Mapping

from dataforge.engine import outcome as job_outcome
from dataforge.engine.model import Job, QueuedRun, run_step
from dataforge.engine.operation import Catalog


def lets_queue_go_on(job: Job, catalog: Catalog) -> bool:
    rules = catalog.outcome_rules()
    op = catalog.maybe_get(job.job_type)
    if job.status == "completed":
        effective = job_outcome.effective_status(job.job_type, job.status, job.stats, rules=rules)
        if effective == "completed":
            if job.lets_next_start is not None:
                clean = job.lets_next_start
            elif op is not None:
                verdict = op.verdict(job.stats, job.generates)
                clean = verdict.status == "completed" and verdict.lets_next_start
            else:
                clean = job_outcome.finished_cleanly(
                    job.job_type, job.status, job.stats, rules=rules
                )
            if clean:
                return True
    # A step may let its run go past files that failed, never past a job that failed.
    if (job.workflow_run or {}).get("on_failed_files") != "continue":
        return False
    if job.status == "completed":
        return True
    # Failed files alone can fail a job too, with the message its stats give; a crash has its own.
    file_failure = op.verdict(job.stats, job.generates).error if op is not None else None
    return job.status == "failed" and file_failure is not None and job.error in {None, file_failure}


def queue_stop_reason(previous: Job | None, catalog: Catalog) -> str:
    if previous is None:
        return "Not run: the job before it was deleted."
    label = job_outcome.job_type_label(previous.job_type, labels=catalog.labels())
    outcome = job_outcome.effective_status(
        previous.job_type, previous.status, previous.stats, rules=catalog.outcome_rules()
    )
    verb = {
        "cancelled": "was cancelled",
        "interrupted": "was interrupted",
        "completed": "finished with failed files",
    }.get(outcome, "failed")
    return f"Not run: {label} before it {verb}."


class FolderQueue:
    """In-memory per-folder active worker and waiting queue state."""

    def __init__(self) -> None:
        #: Per folder, the jobs waiting behind its active one, in start order.
        self.queues: dict[str, list[QueuedRun]] = {}
        #: Per folder, the job id whose worker thread currently owns execution.
        self.active_worker: dict[str, str] = {}

    def is_active_folder(self, folder_key: str) -> bool:
        return folder_key in self.active_worker

    def set_active_worker(self, folder_key: str, job_id: str) -> None:
        self.active_worker[folder_key] = job_id

    def active_folder_for(self, job_id: str) -> str | None:
        return next(
            (folder for folder, worker_id in self.active_worker.items() if worker_id == job_id),
            None,
        )

    def enqueue(self, folder_key: str, runs: list[QueuedRun]) -> None:
        if runs:
            self.queues.setdefault(folder_key, []).extend(runs)

    def queued_for(self, folder_key: str) -> list[QueuedRun]:
        return list(self.queues.get(folder_key, ()))

    def dequeue(self, job_id: str) -> bool:
        for folder, queue in self.queues.items():
            for index, run in enumerate(queue):
                if run.job_id == job_id:
                    del queue[index]
                    if not queue:
                        del self.queues[folder]
                    return True
        return False

    def pop_all(self, folder_key: str) -> list[QueuedRun]:
        return self.queues.pop(folder_key, [])

    def advance(
        self,
        folder_key: str,
        finished_id: str,
        *,
        can_continue: bool,
    ) -> tuple[QueuedRun | None, list[QueuedRun]]:
        """Return ``(next_run, cancelled_runs)`` for ``folder_key`` when ``finished_id`` exits."""
        if self.active_worker.get(folder_key) != finished_id:
            return None, []
        queue = self.queues.get(folder_key)
        if not queue:
            self.active_worker.pop(folder_key, None)
            return None, []
        if can_continue:
            next_run = queue.pop(0)
            if not queue:
                del self.queues[folder_key]
            self.active_worker[folder_key] = next_run.job_id
            return next_run, []

        self.active_worker.pop(folder_key, None)
        return None, self.queues.pop(folder_key, [])

    def extract_following_workflow_steps(
        self,
        folder_key: str,
        run_id: object,
        after_step: int,
        jobs: Mapping[str, Job],
    ) -> list[QueuedRun]:
        queue = self.queues.get(folder_key)
        if not queue:
            return []
        remaining: list[QueuedRun] = []
        dropped: list[QueuedRun] = []
        for run in queue:
            other = jobs.get(run.job_id)
            other_wf = other.workflow_run if other is not None else None
            if (
                other is not None
                and other_wf is not None
                and other_wf.get("id") == run_id
                and run_step(other) > after_step
            ):
                dropped.append(run)
            else:
                remaining.append(run)
        if not dropped:
            return []
        if remaining:
            self.queues[folder_key] = remaining
        else:
            del self.queues[folder_key]
        return dropped

    def clear(self) -> None:
        self.queues.clear()
