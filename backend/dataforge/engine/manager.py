"""Background operations engine: per-folder queued jobs and isolated direct runs.

Queued jobs run one per folder at a time, with the rest queued; a bad finish cancels the queue.
Jobs that work the CPU hard share a few FIFO slots across all folders. Direct runs (such as
timeline exports and generative fills) execute outside the folder queue and job history.
"""

from __future__ import annotations

import logging
import threading
import uuid
from collections import OrderedDict
from collections.abc import Sequence
from contextlib import AbstractContextManager, nullcontext, suppress
from functools import partial
from pathlib import Path
from typing import Any

from pydantic import BaseModel

from dataforge.assets.changes import Changes, current_changes
from dataforge.engine.announcing import JobAnnouncer
from dataforge.engine.catalog_slot import default_catalog
from dataforge.engine.direct import DirectRunRegistry
from dataforge.engine.folder_view import ScanFolderView
from dataforge.engine.model import (
    ACTIVE_STATUSES,
    JOB_STATUSES,
    JOB_TYPES,
    DirectLimitError,
    Job,
    JobSpec,
    JobStep,
    JobUndoError,
    QueuedRun,
    WorkflowResumeError,
    copy_job,
    run_step,
    stored_literal,
    utc_now,
)
from dataforge.engine.operation import (
    Catalog,
    Operation,
    Run,
    RunContext,
    RunResult,
    Scope,
)
from dataforge.engine.queue import FolderQueue, lets_queue_go_on, queue_stop_reason
from dataforge.engine.resources import COMPUTE_JOB_SLOTS, Resource, ResourcePool
from dataforge.engine.runner import ProgressCallback
from dataforge.engine.scope import resolve_selected_media
from dataforge.engine.store_access import JobStoreAccess
from dataforge.engine.wire import JobHistoryStatus, JobType, OnFailedFiles
from dataforge.platform.compute import ComputeExecutor, get_compute_pool
from dataforge.platform.files.paths import normalize_user_path, resolve_path
from dataforge.platform.model_server.served_model import observe_thinking
from dataforge.platform.revisions import next_revision
from dataforge.platform.settings import effective_settings

#: Bounds tombstones kept so long-running sessions do not leak deleted job ids.
_MAX_DELETED_IDS = 10_000

logger = logging.getLogger(__name__)

# Re-export core types for existing callers that import them from engine.manager.
_QueuedRun = QueuedRun

__all__ = [
    "ACTIVE_STATUSES",
    "COMPUTE_JOB_SLOTS",
    "JOB_STATUSES",
    "JOB_TYPES",
    "DirectLimitError",
    "Job",
    "JobManager",
    "JobSpec",
    "JobStep",
    "JobUndoError",
    "QueuedRun",
    "WorkflowResumeError",
    "_QueuedRun",
    "job_manager",
]


def _noop_undo(_record: dict[str, object]) -> None:
    return None


def _noop_thinking(_thinking: str) -> None:
    return None


def _selected_paths(params: dict[str, object]) -> list[Path] | None:
    selected = params.get("selected_paths")
    return selected if isinstance(selected, list) else None


def _validate_operation_settings(
    op: Operation[Any],
    params: dict[str, object],
    *,
    typed_settings: BaseModel | None = None,
) -> BaseModel:
    if typed_settings is not None:
        return typed_settings
    known = {key: value for key, value in params.items() if key in op.settings.model_fields}
    return op.settings.model_validate(known)


class JobManager:
    def __init__(
        self,
        *,
        catalog: Catalog | None = None,
        store: JobStoreAccess | None = None,
        resources: ResourcePool | None = None,
        announcer: JobAnnouncer | None = None,
        changes: Changes | None = None,
        compute: ComputeExecutor | None = None,
    ) -> None:
        self._bound_catalog = catalog
        self._bound_changes = changes
        self._bound_compute = compute
        self._store = store if store is not None else JobStoreAccess()
        self._resources = resources if resources is not None else ResourcePool()
        self._queue = FolderQueue()
        self._announcer = announcer if announcer is not None else JobAnnouncer()

        self._jobs: dict[str, Job] = {}
        self._lock = threading.Lock()
        self._resume_lock = threading.Lock()
        self._cancel_flags: dict[str, threading.Event] = {}
        self._deleted_ids: OrderedDict[str, None] = OrderedDict()

        # Direct runs stay outside SQLite job history and folder queues.
        self._direct = DirectRunRegistry(
            self._resources,
            changes_provider=self._changes,
            compute_provider=self._compute,
        )

    def bind_catalog(self, catalog: Catalog) -> None:
        self._bound_catalog = catalog

    def bind_services(
        self,
        *,
        changes: Changes | None = None,
        compute: ComputeExecutor | None = None,
    ) -> None:
        if changes is not None:
            self._bound_changes = changes
        if compute is not None:
            self._bound_compute = compute

    def _changes(self) -> Changes:
        return self._bound_changes if self._bound_changes is not None else current_changes()

    def _compute(self) -> ComputeExecutor:
        return self._bound_compute if self._bound_compute is not None else get_compute_pool()

    def _catalog(self) -> Catalog:
        if self._bound_catalog is not None:
            return self._bound_catalog
        return default_catalog()

    def _get_operation(self, operation_id: str) -> Operation[Any]:
        return self._catalog().get(operation_id)

    def _mark_deleted_unlocked(self, job_id: str) -> None:
        self._deleted_ids[job_id] = None
        self._deleted_ids.move_to_end(job_id)
        while len(self._deleted_ids) > _MAX_DELETED_IDS:
            self._deleted_ids.popitem(last=False)

    def initialize(self) -> None:
        catalog = self._catalog()
        rules = catalog.outcome_rules()
        for stored in self._store.recover_stale_jobs():
            self._recover_folder(Job.from_dict(stored), catalog)
            self._announcer.notify_outcome(stored, rules=rules)

    def acquire_slot(
        self, resource: Resource, cancel_event: threading.Event
    ) -> AbstractContextManager[None]:
        """Acquire a shared execution slot, waiting until available or cancelled."""
        return self._resources.acquire(resource, cancel_event)

    # ------------------------------------------------------------------
    # Section 3.2 engine API (queued runs + direct runs)
    # ------------------------------------------------------------------

    def start(self, operation_id: str, scope: Scope, settings: BaseModel) -> Run:
        """Validate/prepare synchronously, then queue and start ``operation_id``."""
        folder = resolve_path(scope.folder.expanduser())
        normalized_scope = Scope(
            folder=folder,
            files=scope.files,
            requested=scope.requested,
            as_step=scope.as_step,
        )
        op = self._get_operation(operation_id)
        job_type = stored_literal({"id": op.id}, "id", JOB_TYPES)
        validated = op.settings.model_validate(settings.model_dump())
        step = JobStep(
            job_type=job_type,
            params={
                **validated.model_dump(),
                "selected_paths": normalized_scope.files,
            },
            settings=validated.model_dump(mode="json"),
            paths=normalized_scope.requested,
            typed_settings=validated,
            as_step=normalized_scope.as_step,
        )
        prepared = self._prepare_step(op, normalized_scope, validated, step.params)
        jobs, start_now = self._register_jobs(folder, [step], first_prepared=prepared)
        if start_now is not None:
            self._spawn_worker(start_now)
        return jobs[0].to_run(catalog=self._catalog())

    def start_chain(
        self,
        folder: Path,
        steps: Sequence[tuple[str, BaseModel, OnFailedFiles]],
        name: str,
        *,
        scope: Scope | None = None,
    ) -> list[Run]:
        """Queue a workflow chain; only the first step validates/prepares up front."""
        if not steps:
            raise ValueError("A workflow needs at least one step")
        resolved_folder = resolve_path(folder.expanduser())
        files = scope.files if scope is not None else None
        requested = scope.requested if scope is not None else None
        last_index = len(steps) - 1
        job_steps: list[JobStep] = []
        for index, (operation_id, step_settings, on_failed) in enumerate(steps):
            op = self._get_operation(operation_id)
            if op.step_settings is None:
                raise ValueError(f"{op.label} cannot be used as a workflow step")
            if op.step_last and index != last_index:
                raise ValueError(f"{op.label} must be the last step of a workflow")
            disallowed = step_settings.model_fields_set - set(op.step_settings.model_fields)
            if disallowed:
                joined = ", ".join(sorted(disallowed))
                raise ValueError(f"{op.label} step settings do not accept: {joined}")
            job_type = stored_literal({"id": op.id}, "id", JOB_TYPES)
            validated_step = op.step_settings.model_validate(step_settings.model_dump())
            step_raw = validated_step.model_dump()
            validated_run = _validate_operation_settings(op, step_raw)
            if op.generates(validated_run):
                raise ValueError(
                    f"{op.label} generates new files and cannot be used as a workflow step"
                )
            job_steps.append(
                JobStep(
                    job_type=job_type,
                    params={
                        **step_raw,
                        "selected_paths": files,
                    },
                    settings=validated_step.model_dump(mode="json"),
                    paths=requested,
                    on_failed_files=on_failed,
                    typed_settings=validated_run,
                    as_step=True,
                )
            )
        jobs = self.queue_workflow(resolved_folder, job_steps, name)
        catalog = self._catalog()
        return [job.to_run(catalog=catalog) for job in jobs]

    def resume_chain(self, run_id: str) -> list[Run] | None:
        jobs = self.resume_workflow(run_id)
        if jobs is None:
            return None
        catalog = self._catalog()
        return [job.to_run(catalog=catalog) for job in jobs]

    def start_direct(
        self,
        operation_id: str,
        target: Path,
        settings: BaseModel,
        *,
        tab: str | None = None,
    ) -> Run:
        """Start an isolated direct run outside the folder queue and job history."""
        return self._direct.start(self._get_operation(operation_id), target, settings, tab=tab)

    def run_and_wait(
        self,
        operation_id: str,
        target: Path,
        settings: BaseModel,
        *,
        tab: str | None = None,
        timeout: float | None = None,
    ) -> RunResult:
        """Start a direct run and wait atomically, immune to remembered-limit eviction."""
        return self._direct.run_and_wait(
            self._get_operation(operation_id),
            target,
            settings,
            tab=tab,
            timeout=timeout,
        )

    def wait(self, run_id: str, *, timeout: float | None = None) -> RunResult:
        """Block until direct run ``run_id`` completes; re-raises its original exception."""
        return self._direct.wait(run_id, timeout=timeout)

    def cancel_target(
        self,
        target: str | Path,
        *,
        operation_id: str | None = None,
    ) -> int:
        """Cancel all active or slot-waiting direct runs targeting ``target``."""
        return self._direct.cancel_target(target, operation_id=operation_id)

    def list_direct(self, operation_id: str, folder: Path | str | None = None) -> list[Run]:
        """List active and remembered direct runs for ``operation_id``, newest first."""
        return self._direct.list_runs(operation_id, folder=folder)

    def clear_direct_runs(self) -> None:
        """Cancel active direct runs and drop remembered entries (for test isolation)."""
        self._direct.clear()

    def clear_memory_for_tests(self) -> None:
        """Drop in-memory jobs, folder queues, and announcer state without touching SQLite."""
        with self._lock:
            self._jobs.clear()
            self._queue.queues.clear()
            self._queue.active_worker.clear()
            self._cancel_flags.clear()
            self._announcer.clear()

    def get(self, run_id: str) -> Run | None:
        direct = self._direct.get(run_id)
        if direct is not None:
            return direct
        job = self.get_job(run_id)
        if job is None:
            return None
        return job.to_run(catalog=self._catalog())

    def cancel(self, run_id: str) -> Run | None:
        direct = self._direct.cancel(run_id)
        if direct is not None:
            return direct
        job = self.cancel_job(run_id)
        if job is None:
            return None
        return job.to_run(catalog=self._catalog())

    def undo(self, run_id: str) -> dict[str, object] | None:
        return self.undo_job(run_id)

    # ------------------------------------------------------------------
    # Queued job API (existing routes and tests)
    # ------------------------------------------------------------------

    def get_job(self, job_id: str) -> Job | None:
        with self._lock:
            job = self._jobs.get(job_id)
            if job is not None:
                return copy_job(job)
        return self._store.get_job(job_id)

    def get_job_results(self, job_id: str) -> list[dict[str, object]] | None:
        """``None`` when no such job exists."""
        with self._lock:
            job = self._jobs.get(job_id)
            if job is not None:
                return list(job.results)
        return self._store.get_job_results(job_id)

    def snapshot_revision(self) -> int:
        """Read before ``list_jobs``: every save stamped below it is already stored."""
        # Saves stamp and write under this lock, so none is half-done while it is held.
        with self._lock:
            return next_revision()

    def list_jobs(
        self,
        *,
        limit: int = 100,
        offset: int = 0,
        job_types: Sequence[str] | None = None,
        status: JobHistoryStatus | None = None,
        folder: str | None = None,
    ) -> list[Job]:
        stored_jobs = self._store.list_raw(
            limit=limit, offset=offset, job_types=job_types, status=status, folder=folder
        )

        with self._lock:
            memory_jobs = {job_id: copy_job(job) for job_id, job in self._jobs.items()}

        jobs: list[Job] = []
        for stored in stored_jobs:
            job_id = str(stored["id"])
            if job_id in memory_jobs:
                jobs.append(memory_jobs[job_id])
            else:
                jobs.append(Job.from_dict(stored))
        return jobs

    def get_latest_job_for_folder(
        self,
        folder: str,
        *,
        job_type: JobType | None = None,
    ) -> Job | None:
        with self._lock:
            # The running job is what the folder is doing, and running jobs live in memory.
            running = self._memory_job_for_folder_unlocked(
                folder, job_type=job_type, statuses=frozenset({"running"})
            )
            if running is not None:
                return copy_job(running)
            memory_match = self._memory_job_for_folder_unlocked(folder, job_type=job_type)
            memory_copy = copy_job(memory_match) if memory_match is not None else None

        stored = self._store.get_latest_raw_for_folder(folder, job_type=job_type)
        if memory_copy is not None and stored is not None:
            if memory_copy.created_at >= str(stored["created_at"]):
                return memory_copy
            return Job.from_dict(stored)

        if memory_copy is not None:
            return memory_copy
        if stored is not None:
            return Job.from_dict(stored)
        return None

    def active_jobs(self) -> list[Job]:
        with self._lock:
            return [copy_job(job) for job in self._jobs.values() if job.status in ACTIVE_STATUSES]

    def get_active_job_for_folder(
        self,
        folder: str,
        *,
        job_type: JobType | None = None,
    ) -> Job | None:
        with self._lock:
            active = self._memory_job_for_folder_unlocked(
                folder, job_type=job_type, statuses=frozenset({"running"})
            ) or self._memory_job_for_folder_unlocked(
                folder, job_type=job_type, statuses=ACTIVE_STATUSES
            )
            if active is not None:
                return copy_job(active)
        return self._store.get_active_job_for_folder(folder, job_type=job_type)

    def queue_job(
        self,
        job_type: JobType,
        folder: Path,
        *,
        start_settings: dict[str, object] | None = None,
        **params: object,
    ) -> Job:
        """``params`` go to the runner; validated now and again when a queued job starts."""
        folder = resolve_path(folder.expanduser())
        op = self._get_operation(job_type)
        typed = _validate_operation_settings(op, params)
        scope = Scope(folder=folder, files=_selected_paths(params))
        prepared = self._prepare_step(op, scope, typed, params)

        step = JobStep(
            job_type,
            params,
            settings=start_settings,
            typed_settings=typed,
        )
        jobs, start_now = self._register_jobs(folder, [step], first_prepared=prepared)
        if start_now is not None:
            self._spawn_worker(start_now)
        return jobs[0]

    def queue_workflow(
        self,
        folder: Path,
        steps: Sequence[JobStep],
        name: str,
    ) -> list[Job]:
        """Only the first step is validated now; earlier steps may create what a later one needs."""
        if not steps:
            raise ValueError("A workflow needs at least one step")
        folder = resolve_path(folder.expanduser())
        first = steps[0]
        first_op = self._get_operation(first.job_type)
        first_typed = _validate_operation_settings(
            first_op, first.params, typed_settings=first.typed_settings
        )
        first_scope = Scope(
            folder=folder,
            files=_selected_paths(first.params),
            requested=first.paths,
            as_step=True,
        )
        prepared = self._prepare_step(first_op, first_scope, first_typed, first.params)

        run_tag: dict[str, object] = {"id": uuid.uuid4().hex, "name": name}
        jobs, start_now = self._register_jobs(folder, steps, run_tag, first_prepared=prepared)
        if start_now is not None:
            self._spawn_worker(start_now)
        return jobs

    def resume_workflow(self, job_id: str) -> list[Job] | None:
        """Queue the step that stopped its run again, then the steps it kept from running.

        ``None`` when no such job exists. The jobs keep their settings, the run's scope, its id and
        its step numbers. Raises :class:`WorkflowResumeError` when the job did not stop its run, and
        ``ValueError`` when a file of the scope is gone or the first step no longer validates.
        """
        with self._resume_lock:
            catalog = self._catalog()
            stopped = self.get_job(job_id)
            if stopped is None:
                return None
            run = stopped.workflow_run
            if run is None or stopped.settings is None or stopped.status in ACTIVE_STATUSES:
                raise WorkflowResumeError("Only a finished workflow step can resume its run")
            if lets_queue_go_on(stopped, catalog):
                raise WorkflowResumeError("This step did not stop its workflow run")

            step_number = run_step(stopped)
            skipped: list[Job] = []
            for later in self._store.list_workflow_run_jobs(str(run.get("id"))):
                if later.id == stopped.id or run_step(later) < step_number:
                    continue
                # The run's own later steps were queued with it; anything else is a resume since.
                never_ran = later.status == "cancelled" and later.started_at is None
                if run_step(later) == step_number or not never_ran:
                    raise WorkflowResumeError("This workflow run was resumed or went on since")
                skipped.append(later)

            folder = resolve_path(Path(stopped.folder))
            selected_paths = resolve_selected_media(folder, stopped.paths)
            steps = [
                self._step_from_stored_job(job, selected_paths, stopped.paths, catalog)
                for job in [stopped, *sorted(skipped, key=run_step)]
            ]
            first_op = catalog.get(steps[0].job_type)
            first_typed = _validate_operation_settings(
                first_op, steps[0].params, typed_settings=steps[0].typed_settings
            )
            first_scope = Scope(
                folder=folder,
                files=selected_paths,
                requested=stopped.paths,
                as_step=True,
            )
            prepared = self._prepare_step(first_op, first_scope, first_typed, steps[0].params)

            run_tag = {"id": run.get("id"), "name": run.get("name")}
            steps_total = run.get("steps")
            # Register replacements first so a save error never destroys the skipped history.
            jobs, start_now = self._register_jobs(
                folder,
                steps,
                run_tag,
                first_step=step_number,
                step_count=steps_total if isinstance(steps_total, int) else None,
                first_prepared=prepared,
            )
            for job in skipped:
                self.delete_job(job.id)
            if start_now is not None:
                self._spawn_worker(start_now)
            return jobs

    def _step_from_stored_job(
        self,
        job: Job,
        selected_paths: list[Path] | None,
        requested_paths: list[str] | None,
        catalog: Catalog,
    ) -> JobStep:
        op = catalog.get(job.job_type)
        schema = op.step_settings or op.settings
        validated_step = schema.model_validate(job.settings or {})
        raw_settings = validated_step.model_dump()
        on_failed_raw = (job.workflow_run or {}).get("on_failed_files", "stop")
        on_failed: OnFailedFiles = "continue" if on_failed_raw == "continue" else "stop"
        params: dict[str, object] = {
            **raw_settings,
            "selected_paths": selected_paths,
        }
        return JobStep(
            job.job_type,
            params,
            settings=validated_step.model_dump(mode="json"),
            paths=requested_paths,
            on_failed_files=on_failed,
            typed_settings=_validate_operation_settings(op, params),
            as_step=True,
        )

    def queued_jobs(self, folder: str) -> list[Job]:
        with self._lock:
            runs = self._queue.queued_for(str(normalize_user_path(folder)))
            return [copy_job(self._jobs[run.job_id]) for run in runs if run.job_id in self._jobs]

    def cancel_job(self, job_id: str) -> Job | None:
        with self._lock:
            job = self._jobs.get(job_id)
            cancel_event = self._cancel_flags.get(job_id)
            if job is None:
                return self._store.get_job(job_id)

            if cancel_event is None or job.status not in ACTIVE_STATUSES:
                return copy_job(job)
            cancel_event.set()
            # A queued job has no worker to notice the flag.
            if self._queue.dequeue(job_id):
                job.status = "cancelled"
                job.warning = None
                job.lets_next_start = False
                job.finished_at = utc_now()
                self._save_snapshot(job_id, job.to_dict(catalog=self._catalog()), force=True)
                self._cancel_following_workflow_steps_unlocked(job)
            return copy_job(job)

    def _cancel_following_workflow_steps_unlocked(self, cancelled: Job) -> None:
        """Keep later queued steps of a workflow from running after an earlier step is cancelled."""
        workflow = cancelled.workflow_run
        if workflow is None:
            return
        dropped = self._queue.extract_following_workflow_steps(
            cancelled.folder, workflow.get("id"), run_step(cancelled), self._jobs
        )
        if not dropped:
            return
        catalog = self._catalog()
        reason = queue_stop_reason(cancelled, catalog)
        for run in dropped:
            other = self._jobs.get(run.job_id)
            if other is None:
                continue
            run.cancel_event.set()
            other.status = "cancelled"
            other.error = reason
            other.warning = None
            other.lets_next_start = False
            other.finished_at = utc_now()
            try:
                self._save_snapshot(
                    run.job_id, other.to_dict(catalog=catalog), notify=False, force=True
                )
            except Exception:
                logger.exception("Could not save cancelled workflow step %s", run.job_id)

    def undo_job(self, job_id: str) -> dict[str, object] | None:
        """Raises :class:`JobUndoError` while the job runs or nothing is left to undo."""
        with self._lock:
            job = self._jobs.get(job_id) or self._store.get_job(job_id)
            if job is None:
                return None
            if job.status in ACTIVE_STATUSES:
                raise JobUndoError("The job is still running")
            records = self._store.take_job_undo(job_id)
            if records is None:
                raise JobUndoError("Nothing left to undo for this job")
            op = self._get_operation(job.job_type)
            if op.undo is None:
                raise JobUndoError("Nothing left to undo for this job")
            job.undoable = False
            self._jobs[job_id] = job
            self._save_snapshot(job_id, job.to_dict(catalog=self._catalog()), force=True)
        # Each restore waits on its caption's claim.
        outcome, retry = op.undo(records)
        if retry:
            with self._lock:
                if job_id not in self._deleted_ids:
                    self._store.save_job_undo(job_id, retry)
                    job.undoable = True
                    self._save_snapshot(job_id, job.to_dict(catalog=self._catalog()), force=True)
        return outcome

    def delete_job(self, job_id: str) -> bool:
        stored = self._store.get_raw(job_id)
        with self._lock:
            memory_job = self._jobs.get(job_id)

        if stored is None and memory_job is None:
            return False

        had_memory = memory_job is not None

        if memory_job is not None and memory_job.status in ACTIVE_STATUSES:
            self.cancel_job(job_id)

        with self._lock:
            active_folder = self._queue.active_folder_for(job_id)
            current = self._jobs.get(job_id)
            self._forget_unlocked(job_id)
            self._mark_deleted_unlocked(job_id)
            if active_folder is not None:
                # Cancel jobs already queued behind this worker now; anything queued later waits
                # for the worker to exit and runs next instead of being cancelled by the dead job.
                self._cancel_folder_queue_unlocked(
                    active_folder,
                    job_id,
                    None,
                    workflow=current.workflow_run if current is not None else None,
                )
            deleted_store = self._store.delete_job(job_id)
            self._announcer.publish_removed([job_id])

        return deleted_store or had_memory

    def prune_finished(self, days: int) -> int:
        with self._lock:
            pruned = self._store.prune_finished_jobs(days)
            for job_id in pruned:
                self._forget_unlocked(job_id)
            if pruned:
                self._announcer.publish_removed(pruned)
        return len(pruned)

    def delete_all_jobs(self) -> int:
        with self._lock:
            for job_id, job in list(self._jobs.items()):
                if job.status in ACTIVE_STATUSES:
                    cancel_event = self._cancel_flags.get(job_id)
                    if cancel_event is not None:
                        cancel_event.set()

            # Every live worker is in memory.
            for job_id in self._jobs:
                self._mark_deleted_unlocked(job_id)
            memory_ids = list(self._jobs)

            self._jobs.clear()
            self._queue.clear()
            self._cancel_flags.clear()
            self._announcer.clear()

            # So a worker cannot re-insert a ``running`` row after we clear.
            stored_ids = self._store.delete_all_jobs()
            removed = list(dict.fromkeys([*stored_ids, *memory_ids]))
            if removed:
                self._announcer.publish_removed(removed)
            return len(stored_ids)

    # ------------------------------------------------------------------
    # Internal execution & single save funnel
    # ------------------------------------------------------------------

    def _make_run_context(
        self,
        *,
        run_id: str,
        cancel_event: threading.Event,
        on_progress: ProgressCallback | None,
        tab: str | None = None,
        direct: bool = False,
        folder: Path | None = None,
        legacy_params: dict[str, object] | None = None,
    ) -> RunContext:
        return RunContext(
            run_id=run_id,
            changes=self._changes(),
            compute=self._compute(),
            settings=effective_settings(),
            should_cancel=cancel_event.is_set,
            on_progress=on_progress,
            slot=lambda resource: self._resources.acquire(resource, cancel_event),
            undo_journal=_noop_undo if direct else partial(self._journal_undo_record, run_id),
            thinking_recorder=_noop_thinking if direct else partial(self._record_thinking, run_id),
            tab=tab,
            folder_view=ScanFolderView(folder) if folder is not None else None,
            legacy_params=legacy_params,
        )

    def _prepare_step(
        self,
        op: Operation[Any],
        scope: Scope,
        settings: BaseModel,
        raw_params: dict[str, object],
    ) -> object:
        if op.prepare is None:
            return None
        ctx = self._make_run_context(
            run_id="",
            cancel_event=threading.Event(),
            on_progress=None,
            direct=True,
            folder=scope.folder,
            legacy_params=raw_params,
        )
        return op.prepare(ctx, scope, settings)

    def _journal_undo_record(self, job_id: str, record: dict[str, object]) -> None:
        """Stored before the write, so a failed or cut-off job can still be undone."""
        with self._lock:
            if job_id in self._deleted_ids:
                return
        self._store.save_job_undo(job_id, [record])
        with self._lock:
            job = self._jobs.get(job_id)
            if job is not None:
                job.undoable = True

    def _recover_folder(self, job: Job, catalog: Catalog) -> None:
        """A queued job never started, so it left nothing half done."""
        op = catalog.maybe_get(job.job_type)
        if op is None or op.recover is None or job.started_at is None:
            return
        try:
            op.recover(Path(job.folder))
        except Exception:
            logger.exception("Could not repair %s after its interrupted job", job.folder)

    def _spawn_worker(self, run: QueuedRun, *, revalidate: bool = False) -> None:
        prefix = run.operation.thread_prefix or run.operation.id.replace("_", "-")
        thread = threading.Thread(
            target=lambda: self._run_managed_job(run, revalidate=revalidate),
            name=f"{prefix}-{run.job_id[:8]}",
            daemon=True,
        )
        thread.start()

    def _register_jobs(
        self,
        folder: Path,
        steps: Sequence[JobStep],
        workflow_run: dict[str, object] | None = None,
        *,
        first_step: int = 1,
        step_count: int | None = None,
        first_prepared: object = None,
    ) -> tuple[list[Job], QueuedRun | None]:
        """Queue ``steps`` in order; ``None`` when the first waits in the folder's queue."""
        catalog = self._catalog()
        with self._lock:
            # One lock hold, so the active job cannot finish between the decision and the queueing.
            folder_key = str(folder)
            busy = (
                self._queue.is_active_folder(folder_key)
                or self._memory_job_for_folder_unlocked(folder_key, statuses=ACTIVE_STATUSES)
                is not None
            )

            jobs: list[Job] = []
            runs: list[QueuedRun] = []
            count = len(steps) if step_count is None else step_count
            for index, step in enumerate(steps):
                tag = (
                    {
                        **workflow_run,
                        "step": first_step + index,
                        "steps": count,
                        "on_failed_files": step.on_failed_files,
                    }
                    if workflow_run is not None
                    else None
                )
                prepared = first_prepared if index == 0 else None
                job, run = self._new_job_unlocked(
                    folder,
                    step,
                    tag,
                    catalog,
                    prepared=prepared,
                    has_prepared=(index == 0),
                )
                jobs.append(job)
                runs.append(run)

            # Saved before any worker exists, which would otherwise overwrite its running frame.
            try:
                for job in jobs:
                    self._save_snapshot(job.id, job.to_dict(catalog=catalog))
            except Exception:
                self._discard_unsaved_unlocked(jobs)
                raise
            if not busy:
                self._queue.set_active_worker(folder_key, runs[0].job_id)
            waiting = runs if busy else runs[1:]
            self._queue.enqueue(folder_key, waiting)

        return jobs, None if busy else runs[0]

    def _new_job_unlocked(
        self,
        folder: Path,
        step: JobStep,
        workflow_run: dict[str, object] | None,
        catalog: Catalog | None = None,
        *,
        prepared: object = None,
        has_prepared: bool = False,
    ) -> tuple[Job, QueuedRun]:
        resolved_catalog = catalog if catalog is not None else self._catalog()
        job_type, params = step.job_type, step.params
        op = resolved_catalog.get(job_type)
        typed = _validate_operation_settings(op, params, typed_settings=step.typed_settings)
        scope = Scope(
            folder=folder,
            files=_selected_paths(params),
            requested=step.paths,
            as_step=step.as_step or workflow_run is not None,
        )
        job_id = uuid.uuid4().hex
        job = Job(
            id=job_id,
            folder=str(folder),
            job_type=job_type,
            workflow=op.run_label(typed),
            workflow_run=workflow_run,
            generates=op.generates(typed),
            instruction_files=op.instruction_files(typed),
            settings=step.settings,
            paths=step.paths,
        )
        self._jobs[job_id] = job
        cancel_event = threading.Event()
        self._cancel_flags[job_id] = cancel_event

        for jid in list(self._jobs):
            existing = self._jobs[jid]
            if (
                jid != job_id
                and existing.folder == job.folder
                and existing.job_type == job_type
                and existing.status not in ACTIVE_STATUSES
            ):
                self._forget_unlocked(jid)

        return job, QueuedRun(
            operation=op,
            job_id=job_id,
            folder=folder,
            cancel_event=cancel_event,
            scope=scope,
            settings=typed,
            raw_params=params,
            prepared=prepared,
            has_prepared=has_prepared,
        )

    def _forget_unlocked(self, job_id: str) -> None:
        self._jobs.pop(job_id, None)
        self._cancel_flags.pop(job_id, None)
        self._announcer.forget(job_id)

    def _discard_unsaved_unlocked(self, jobs: list[Job]) -> None:
        """Drop a registration whose save failed; a kept job would hold its folder forever."""
        ids = [job.id for job in jobs]
        for job_id in ids:
            self._jobs.pop(job_id, None)
            self._cancel_flags.pop(job_id, None)
        saved = [job_id for job_id in ids if self._announcer.forget(job_id)]
        if saved:
            with suppress(Exception):
                for job_id in saved:
                    self._store.delete_job(job_id)
            self._announcer.publish_removed(saved)

    def _run_managed_job(self, run: QueuedRun, *, revalidate: bool = False) -> None:
        try:
            self._execute(run, revalidate=revalidate)
        finally:
            next_run = self._advance_queue(str(run.folder), run.job_id)
            if next_run is not None:
                self._spawn_worker(next_run, revalidate=True)

    def _execute(self, run: QueuedRun, *, revalidate: bool) -> None:
        job_id, cancel_event = run.job_id, run.cancel_event
        # Re-read from catalog so test overrides of an operation take effect on queued runs too.
        op = self._catalog().maybe_get(run.operation.id) or run.operation
        # Waits as ``queued``; the folder queue behind it waits too.
        slot = (
            self._resources.acquire(op.slot, cancel_event) if op.slot is not None else nullcontext()
        )
        with slot, observe_thinking(partial(self._record_thinking, job_id)):
            if not self._begin_job(job_id, cancel_event):
                return

            ctx = self._make_run_context(
                run_id=job_id,
                cancel_event=cancel_event,
                on_progress=self._progress_callback(job_id),
                folder=run.folder,
                legacy_params=run.raw_params,
            )
            try:
                prepared = run.prepared
                # The folder may have changed while the job waited.
                if (revalidate or not run.has_prepared) and op.prepare is not None:
                    prepared = op.prepare(ctx, run.scope, run.settings)
                result = op.run(ctx, run.scope, run.settings, prepared)
            except Exception as exc:
                self._fail_job(job_id, str(exc))
                return

            self._complete_job(job_id, result, cancel_event.is_set(), op)

    def _cancel_folder_queue_unlocked(
        self,
        folder: str,
        finished_id: str,
        finished: Job | None,
        *,
        workflow: dict[str, object] | None = None,
        dropped: list[QueuedRun] | None = None,
    ) -> None:
        queue = self._queue.pop_all(folder) if dropped is None else dropped
        if not queue:
            return
        catalog = self._catalog()
        reason = queue_stop_reason(finished, catalog)
        run_tag = (
            workflow
            if workflow is not None
            else (finished.workflow_run if finished is not None else None)
        )
        # Recorded before the jobs flip, so whoever sees them cancelled also finds why.
        self._announcer.notify_queue_cancelled(folder, finished_id, len(queue), reason, run_tag)
        for run in queue:
            skipped = self._jobs.get(run.job_id)
            if skipped is None:
                continue
            run.cancel_event.set()
            skipped.status = "cancelled"
            skipped.error = reason
            skipped.warning = None
            skipped.lets_next_start = False
            skipped.finished_at = utc_now()
            # One notification for the whole queue; a DB error must not skip remaining jobs.
            try:
                self._save_snapshot(
                    run.job_id, skipped.to_dict(catalog=catalog), notify=False, force=True
                )
            except Exception:
                logger.exception("Could not save cancelled queued job %s", run.job_id)

    def _advance_queue(self, folder: str, finished_id: str) -> QueuedRun | None:
        """The folder's next run, or ``None``; anything but a clean finish cancels the queue."""
        catalog = self._catalog()
        with self._lock:
            deleted = finished_id in self._deleted_ids
            finished = None if deleted else self._jobs.get(finished_id)
            can_continue = deleted or (finished is not None and lets_queue_go_on(finished, catalog))
            next_run, dropped = self._queue.advance(folder, finished_id, can_continue=can_continue)
            if dropped:
                self._cancel_folder_queue_unlocked(folder, finished_id, finished, dropped=dropped)
            return next_run

    def _begin_job(self, job_id: str, cancel_event: threading.Event) -> bool:
        catalog = self._catalog()
        with self._lock:
            job = self._jobs.get(job_id)
            if job is None:
                return False
            if cancel_event.is_set():
                job.status = "cancelled"
                job.warning = None
                job.lets_next_start = False
                job.finished_at = utc_now()
            else:
                job.status = "running"
                job.started_at = job.started_at or utc_now()
            snapshot = job.to_dict(catalog=catalog)
            self._save_snapshot(job_id, snapshot)

        return not cancel_event.is_set()

    def _record_thinking(self, job_id: str, thinking: str) -> None:
        catalog = self._catalog()
        with self._lock:
            job = self._jobs.get(job_id)
            if job is None:
                return
            job.thinking = thinking
            self._save_snapshot(job_id, job.to_dict(catalog=catalog), force=True)

    def _progress_callback(self, job_id: str) -> ProgressCallback:
        catalog = self._catalog()

        def on_progress(
            current_file: str,
            current_name: str,
            processed: int,
            total: int,
            stats: dict[str, int],
        ) -> None:
            with self._lock:
                active = self._jobs.get(job_id)
                if active is None:
                    return
                active.current_file = current_file
                active.current_name = current_name
                active.processed = processed
                active.total = total
                active.stats = dict(stats)
                self._save_snapshot(job_id, active.to_dict(catalog=catalog))

        return on_progress

    def _fail_job(self, job_id: str, error: str) -> None:
        catalog = self._catalog()
        with self._lock:
            job = self._jobs.get(job_id)
            if job is None:
                return
            job.status = "failed"
            job.error = error
            job.warning = None
            job.lets_next_start = False
            job.finished_at = utc_now()
            self._save_snapshot(job_id, job.to_dict(catalog=catalog))

    def _complete_job(
        self,
        job_id: str,
        result: RunResult,
        cancelled: bool,
        op: Operation[Any],
    ) -> None:
        catalog = self._catalog()
        with self._lock:
            if job_id in self._deleted_ids:
                return
            job = self._jobs.get(job_id)
            if job is None:
                return

            job.total = result.total
            job.processed = result.processed
            job.stats = dict(result.stats)
            job.results = list(result.results)
            job.current_file = None
            job.current_name = None
            job.finished_at = utc_now()

            if cancelled:
                job.status = "cancelled"
                job.error = None
                job.warning = None
                job.lets_next_start = False
            else:
                verdict = op.verdict(job.stats, job.generates)
                job.status = verdict.status
                job.error = verdict.error
                job.warning = verdict.warning if verdict.status == "completed" else None
                job.lets_next_start = verdict.status == "completed" and verdict.lets_next_start
            self._save_snapshot(job_id, job.to_dict(catalog=catalog))

    def _memory_job_for_folder_unlocked(
        self,
        folder: str,
        *,
        job_type: JobType | None = None,
        statuses: frozenset[str] | None = None,
    ) -> Job | None:
        normalized = str(normalize_user_path(folder))
        for job in reversed(list(self._jobs.values())):
            if job.folder != normalized:
                continue
            if job_type is not None and job.job_type != job_type:
                continue
            if statuses is not None and job.status not in statuses:
                continue
            return job
        return None

    def _save_snapshot(
        self,
        job_id: str,
        snapshot: dict[str, object],
        *,
        notify: bool = True,
        force: bool = False,
    ) -> None:
        """Stamp, write and push a snapshot; mid-run frames are thinned. Caller holds the lock."""
        job = self._jobs.get(job_id)
        if job_id in self._deleted_ids or job is None:
            return

        job.revision = next_revision()
        snapshot["revision"] = job.revision
        if not force and self._announcer.is_thinned(job_id, snapshot):
            return

        self._store.save_job(snapshot)
        self._announcer.publish_snapshot(
            job_id, snapshot, rules=self._catalog().outcome_rules(), notify=notify
        )


job_manager = JobManager()
