"""Engine run/job data models, errors, and snapshot helpers."""

from __future__ import annotations

import threading
from collections.abc import Callable
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime
from pathlib import Path
from typing import TYPE_CHECKING, Any, NamedTuple, get_args

from pydantic import BaseModel

from dataforge.engine.catalog_slot import maybe_default_catalog
from dataforge.engine.operation import Operation, Run, Scope
from dataforge.engine.wire import JobStatus, JobType, OnFailedFiles
from dataforge.platform.errors import ConflictError
from dataforge.platform.files.paths import path_leaf_name

if TYPE_CHECKING:
    from dataforge.engine.operation import Catalog

ACTIVE_STATUSES: frozenset[str] = frozenset({"queued", "running"})

# Derived, so a new status cannot be valid in one place only.
JOB_STATUSES: tuple[JobStatus, ...] = get_args(JobStatus.__value__)
JOB_TYPES: tuple[JobType, ...] = get_args(JobType.__value__)


class JobUndoError(ConflictError):
    code = "job_undo_unavailable"


class DirectLimitError(ConflictError):
    """A direct run exceeded its concurrent or per-target limit."""

    code = "media_busy"


class WorkflowResumeError(Exception):
    """The job did not stop its workflow run, or the run was resumed or went on since."""


def utc_now() -> str:
    return datetime.now(tz=UTC).isoformat()


def stored_text(data: dict[str, object], key: str) -> str | None:
    value = data.get(key)
    return value if isinstance(value, str) else None


def stored_int(data: dict[str, object], key: str) -> int:
    value = data.get(key)
    return value if isinstance(value, int) and not isinstance(value, bool) else 0


def stored_optional_bool(data: dict[str, object], key: str) -> bool | None:
    value = data.get(key)
    return value if isinstance(value, bool) else None


def stored_workflow_run(data: dict[str, object]) -> dict[str, object] | None:
    value = data.get("workflow_run")
    return dict(value) if isinstance(value, dict) else None


def stored_settings(data: dict[str, object]) -> dict[str, object] | None:
    value = data.get("settings")
    return dict(value) if isinstance(value, dict) else None


def stored_paths(data: dict[str, object]) -> list[str] | None:
    value = data.get("paths")
    return [str(path) for path in value] if isinstance(value, list) else None


def stored_literal[T: str](data: dict[str, object], key: str, allowed: tuple[T, ...]) -> T:
    value = data.get(key)
    # A comparison narrows nothing, so `value` stays a plain str.
    for option in allowed:
        if value == option:
            return option
    raise ValueError(f"Stored job {data.get('id')} has an unknown {key}: {value!r}")


def run_step(job: Job) -> int:
    step = (job.workflow_run or {}).get("step")
    return step if isinstance(step, int) else 0


@dataclass
class Job:
    id: str
    folder: str
    job_type: JobType
    status: JobStatus = "queued"
    total: int = 0
    processed: int = 0
    current_file: str | None = None
    current_name: str | None = None
    stats: dict[str, int] = field(default_factory=dict)
    results: list[dict[str, object]] = field(default_factory=list)
    error: str | None = None
    created_at: str = field(default_factory=utc_now)
    started_at: str | None = None
    finished_at: str | None = None
    #: The ComfyUI preset the run used.
    workflow: str | None = None
    #: Stamped on every change, so a client can tell which copy is newer.
    revision: int = 0
    #: Its caption writes can still be undone; computed, never a column.
    undoable: bool = False
    #: ``WorkflowRunTag`` fields when the job is a workflow step.
    workflow_run: dict[str, object] | None = None
    #: Makes new files instead of changing the scope's; fixed when the job is queued.
    generates: bool = False
    #: The folder instruction files the run reads, locked while it runs; never stored.
    instruction_files: frozenset[str] = frozenset()
    #: How it was started, without the paths; ``None`` for jobs from before this was kept.
    settings: dict[str, object] | None = None
    #: A workflow step's requested paths, for resuming its run; ``None`` is the whole folder.
    paths: list[str] | None = None
    #: What the model was sent, which can differ from the choice in ``settings``.
    thinking: str | None = None
    #: Warning from ``Operation.verdict``; derived from outcome rules when ``None``.
    warning: str | None = None
    #: Whether ``Operation.verdict`` lets the next queued job start; derived when ``None``.
    lets_next_start: bool | None = None

    @classmethod
    def from_dict(cls, data: dict[str, object]) -> Job:
        """A column of the wrong shape takes its default."""
        stats = data.get("stats") or {}
        results = data.get("results") or []
        return cls(
            id=str(data["id"]),
            folder=str(data["folder"]),
            status=stored_literal(data, "status", JOB_STATUSES),
            total=stored_int(data, "total"),
            processed=stored_int(data, "processed"),
            current_file=stored_text(data, "current_file"),
            current_name=stored_text(data, "current_name"),
            stats=dict(stats) if isinstance(stats, dict) else {},
            results=list(results) if isinstance(results, list) else [],
            error=stored_text(data, "error"),
            created_at=str(data["created_at"]),
            started_at=stored_text(data, "started_at"),
            finished_at=stored_text(data, "finished_at"),
            job_type=stored_literal(data, "job_type", JOB_TYPES),
            workflow=stored_text(data, "workflow"),
            revision=stored_int(data, "revision"),
            undoable=data.get("undoable") is True,
            workflow_run=stored_workflow_run(data),
            generates=data.get("generates") is True,
            settings=stored_settings(data),
            paths=stored_paths(data),
            thinking=stored_text(data, "thinking"),
            warning=stored_text(data, "warning"),
            lets_next_start=stored_optional_bool(data, "lets_next_start"),
        )

    def derived_error(self, catalog: Catalog | None = None) -> str | None:
        if self.error:
            return self.error
        resolved = catalog if catalog is not None else maybe_default_catalog()
        if resolved is None:
            return None
        op = resolved.maybe_get(self.job_type)
        if op is None:
            return None
        return op.verdict(self.stats, self.generates).error

    def derived_warning(self, catalog: Catalog | None = None) -> str | None:
        if self.status != "completed":
            return None
        if self.warning:
            return self.warning
        resolved = catalog if catalog is not None else maybe_default_catalog()
        if resolved is None:
            return None
        op = resolved.maybe_get(self.job_type)
        if op is None:
            return None
        verdict = op.verdict(self.stats, self.generates)
        return verdict.warning if verdict.status == "completed" else None

    def derived_lets_next_start(self, catalog: Catalog | None = None) -> bool | None:
        if self.status != "completed":
            return False
        if self.lets_next_start is not None:
            return self.lets_next_start
        resolved = catalog if catalog is not None else maybe_default_catalog()
        if resolved is None:
            return None
        op = resolved.maybe_get(self.job_type)
        if op is None:
            return None
        verdict = op.verdict(self.stats, self.generates)
        return verdict.status == "completed" and verdict.lets_next_start

    def to_summary_dict(self, *, catalog: Catalog | None = None) -> dict[str, object]:
        summary: dict[str, object] = {
            "id": self.id,
            "folder": self.folder,
            "folder_name": path_leaf_name(self.folder),
            "job_type": self.job_type,
            "status": self.status,
            "total": self.total,
            "processed": self.processed,
            "current_file": self.current_file,
            "current_name": self.current_name,
            "stats": self.stats,
            "error": self.derived_error(catalog),
            "warning": self.derived_warning(catalog),
            "created_at": self.created_at,
            "started_at": self.started_at,
            "finished_at": self.finished_at,
            "workflow": self.workflow,
            "revision": self.revision,
            "undoable": self.undoable,
            "workflow_run": self.workflow_run,
            "generates": self.generates,
            "settings": self.settings,
            "thinking": self.thinking,
        }
        lets_next = self.derived_lets_next_start(catalog)
        if lets_next is not None:
            summary["lets_next_start"] = lets_next
            summary["finished_cleanly"] = lets_next
        return summary

    def to_dict(self, *, catalog: Catalog | None = None) -> dict[str, object]:
        return {
            **self.to_summary_dict(catalog=catalog),
            "results": self.results,
            "paths": self.paths,
        }

    def to_run(self, *, catalog: Catalog | None = None) -> Run:
        return Run(
            id=self.id,
            operation=self.job_type,
            folder=self.folder,
            target=None,
            status=self.status,
            total=self.total,
            processed=self.processed,
            current_file=self.current_file,
            current_name=self.current_name,
            stats=dict(self.stats),
            results=list(self.results),
            error=self.derived_error(catalog),
            warning=self.derived_warning(catalog),
            created_at=self.created_at,
            started_at=self.started_at,
            finished_at=self.finished_at,
            revision=self.revision,
            details=None,
            direct=False,
        )


def copy_job(job: Job) -> Job:
    """Snapshot mutable containers while the lock is held."""
    return replace(
        job,
        stats=dict(job.stats),
        results=list(job.results),
        workflow_run=dict(job.workflow_run) if job.workflow_run is not None else None,
        settings=dict(job.settings) if job.settings is not None else None,
        paths=list(job.paths) if job.paths is not None else None,
    )


def copy_run(run: Run) -> Run:
    """Snapshot mutable containers of a :class:`Run` while its lock is held."""
    return replace(
        run,
        stats=dict(run.stats),
        results=list(run.results),
    )


@dataclass(frozen=True)
class JobSpec:
    """Legacy descriptor adapted to :class:`Operation` in ``dataforge.app.legacy_operations``."""

    thread_prefix: str
    run: Callable[..., dict[str, object]]
    validate: Callable[..., None]
    failure_message: Callable[[dict[str, int]], str | None] | None = None
    #: Replaces ``failure_message`` for a run that made new files.
    generating_failure_message: Callable[[dict[str, int]], str | None] | None = None
    workflow: Callable[[dict[str, object]], str | None] | None = None
    #: Whether a run with these params makes new files; never otherwise.
    generates: Callable[[dict[str, object]], bool] | None = None
    #: The folder instruction files a run with these params reads; none otherwise.
    instruction_files: Callable[[dict[str, object]], frozenset[str]] | None = None
    #: Works this machine's CPU hard, so it waits for one of the shared compute slots.
    local_compute: bool = False
    #: Repairs the folder after a run the server's restart cut off.
    recover: Callable[[Path], None] | None = None

    def failure(self, stats: dict[str, int], generates: bool = False) -> str | None:
        message = (
            self.generating_failure_message
            if generates and self.generating_failure_message
            else self.failure_message
        )
        return message(stats) if message else None

    def resolve_status(self, job: Job, cancelled: bool) -> tuple[JobStatus, str | None]:
        if cancelled:
            return "cancelled", None
        message = self.failure(job.stats, job.generates)
        return ("failed", message) if message else ("completed", None)


class JobStep(NamedTuple):
    """One job to queue: what its runner is given, and what the job keeps about its start."""

    job_type: JobType
    params: dict[str, object]
    #: The start request without its paths, kept for Retry, Run again and resuming.
    settings: dict[str, object] | None = None
    #: A workflow step's requested paths; ``None`` is the whole folder.
    paths: list[str] | None = None
    on_failed_files: OnFailedFiles = "stop"
    #: Typed settings model when queued through ``Operation`` directly.
    typed_settings: BaseModel | None = None
    #: True when queued as a workflow step.
    as_step: bool = False


@dataclass(frozen=True)
class QueuedRun:
    operation: Operation[Any]
    job_id: str
    folder: Path
    cancel_event: threading.Event
    scope: Scope
    settings: BaseModel
    #: Extra raw params forwarded to the temporary legacy adapter (deleted in T3.9).
    raw_params: dict[str, object] | None = None
    prepared: object = None
    #: True when ``prepare`` already ran synchronously before queuing.
    has_prepared: bool = False
