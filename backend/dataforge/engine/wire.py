from typing import Annotated, Any, Literal

from pydantic import BaseModel, Field, StringConstraints

from dataforge.platform.wire import Thinking

type JobStatus = Literal["queued", "running", "completed", "failed", "cancelled", "interrupted"]

#: Validated against the registered ``Catalog`` at runtime; TS emits the exact union.
type JobType = str

type NotificationVariant = Literal["danger", "warning", "success"]

#: ``job`` rows are composed server-side; ``client`` rows are toasts the UI posted back.
type NotificationSource = Literal["job", "client"]

#: The drawer's status filter; ``stopped`` covers both cancelled and interrupted.
type JobHistoryStatus = Literal["active", "completed", "failed", "stopped"]


class JobSelectionRequest(BaseModel):
    #: ``min_length``: an empty list is a client that meant "nothing", never "everything".
    paths: list[str] | None = Field(
        default=None,
        min_length=1,
        description=(
            "Absolute media paths to limit the job to. Omit to process the full folder; "
            "an empty list is refused."
        ),
    )


#: Frame rates a render can convert to; ``VIDEO_FRAME_RATES`` in constants lists the same ones.
type VideoFrameRate = Literal[16, 24, 25, 30]

type OnFailedFiles = Literal["stop", "continue"]


class WorkflowRunTag(BaseModel):
    """Which workflow run a job belongs to, and where in it."""

    id: str
    name: str
    #: 1-based.
    step: int
    steps: int
    on_failed_files: OnFailedFiles = "stop"


class JobFileResult(BaseModel):
    path: str
    name: str
    status: str
    description: str | None = None
    preview: str | None = None
    message: str | None = None
    #: Same-stem files whose shared caption this row also changed.
    shared_with: list[str] = Field(default_factory=list)


class JobResponse(BaseModel):
    id: str
    folder: str
    folder_name: str = ""
    job_type: JobType
    status: JobStatus
    total: int
    processed: int
    current_file: str | None = None
    current_name: str | None = None
    #: Live step progress within the active item (e.g. ComfyUI sampling); null outside sampling.
    step: int | None = None
    steps: int | None = None
    #: Measured seconds per step for the active pass; null until two steps have been observed.
    seconds_per_step: float | None = Field(default=None, gt=0, allow_inf_nan=False)
    #: UTC ISO timestamp of the latest step update, for smoothing countdowns between steps.
    step_updated_at: str | None = None
    #: Estimated remaining sampling seconds for the active item across active and upcoming passes.
    step_remaining_seconds: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    #: Estimated total sampling seconds for one full item across all passes.
    step_item_seconds: float | None = Field(default=None, gt=0, allow_inf_nan=False)
    stats: dict[str, int] = Field(default_factory=dict)
    error: str | None = None
    #: ``status`` once stats are weighed: a completed job holding API errors reads as failed.
    effective_status: JobStatus = "queued"
    #: Set when the job finished cleanly but skipped work the user should know about.
    warning: str | None = None
    created_at: str
    started_at: str | None = None
    finished_at: str | None = None
    #: The ComfyUI preset name the run used.
    workflow: str | None = None
    #: Of two copies of this job, the one with the higher revision is newer.
    revision: int = 0
    #: Its caption writes can still be taken back, once, with ``POST /jobs/{id}/undo``.
    undoable: bool = False
    #: Set when the job was queued as a step of a workflow.
    workflow_run: WorkflowRunTag | None = None
    #: It writes new files instead of changing the scope's, so it counts generations.
    generates: bool = False
    #: The start request without its paths, or the workflow step's settings; ``None`` for jobs
    #: started before settings were kept. Typed by ``job_type``.
    settings: dict[str, Any] | None = None
    #: The thinking the model was sent; ``None`` until it was asked, and for jobs without a model.
    #: Can differ from the choice in ``settings``, which the model may not offer.
    thinking: Thinking | None = None
    #: Nothing failed or stopped, so the folder's next queued job may start.
    finished_cleanly: bool = False


class WorkflowRunResponse(BaseModel):
    #: The run's jobs, in step order.
    jobs: list[JobResponse]


class JobUndoFailure(BaseModel):
    path: str
    detail: str


class JobUndoResponse(BaseModel):
    restored: list[str] = Field(default_factory=list)
    #: Edited after the job, so left as they are.
    changed: list[str] = Field(default_factory=list)
    failed: list[JobUndoFailure] = Field(default_factory=list)


class JobResultsResponse(BaseModel):
    """Served separately because a finished run over a large folder is megabytes."""

    job_id: str
    results: list[JobFileResult] = Field(default_factory=list)


class JobsResponse(BaseModel):
    jobs: list[JobResponse] = Field(default_factory=list)
    #: Every queued or running job, whatever the filter.
    active_count: int = 0
    #: Jobs matching the filter, across all pages.
    total: int = 0
    #: Every change stamped below this is in ``jobs``; missing lower revisions were deleted.
    revision: int = 0


class JobDeleteResponse(BaseModel):
    deleted_count: int


type RunProgressKind = Literal["job", "export", "edit", "fill", "render"]


def run_progress_payload(
    *,
    kind: RunProgressKind,
    id: str,
    operation: str,
    revision: int,
    status: JobStatus,
    folder: str,
    target: str | None = None,
    progress: float | None = None,
    seconds: float | None = None,
    duration: float | None = None,
    error: str | None = None,
    job: dict[str, object] | None = None,
    export: dict[str, object] | None = None,
    fill: dict[str, object] | None = None,
    render: dict[str, object] | None = None,
) -> dict[str, object]:
    """Build a ``RunProgressEvent`` payload matching ``dataforge.app.wire.RunProgressEvent``."""
    return {
        "type": "run_progress",
        "kind": kind,
        "id": id,
        "operation": operation,
        "revision": revision,
        "status": status,
        "folder": folder,
        "target": target,
        "progress": progress,
        "seconds": seconds,
        "duration": duration,
        "error": error,
        "job": job,
        "export": export,
        "fill": fill,
        "render": render,
    }


class JobsRemovedEvent(BaseModel):
    """Deleted or pruned jobs; a listing older than ``revision`` that still holds them is stale."""

    type: Literal["jobs_removed"] = "jobs_removed"
    ids: list[str] = Field(default_factory=list)
    revision: int = 0


class NotificationRecord(BaseModel):
    id: str
    message: str
    variant: NotificationVariant
    source: NotificationSource = "client"
    #: The job or video export whose outcome this reports; null for toasts the UI raised.
    job_id: str | None = None
    #: Repeats of the newest identical message raise this instead of adding a row.
    count: int = 1
    created_at: str
    read_at: str | None = None


class NotificationsResponse(BaseModel):
    notifications: list[NotificationRecord] = Field(default_factory=list)


class NotificationCreateRequest(BaseModel):
    message: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
    variant: NotificationVariant


class NotificationEvent(BaseModel):
    """Job outcomes and client toasts alike; ``source`` decides which tabs raise a toast."""

    type: Literal["notification"] = "notification"
    notification: NotificationRecord


type OperationId = JobType

type UndoKind = Literal["undo", "originals", "none", "irreversible"]

type ServiceNeed = Literal["vision", "comfy"]

type SampleMode = Literal["none", "preview", "manual"]

type PlanTone = Literal["run", "attn", "dim", "bad"]


class PlanLegendEntry(BaseModel):
    """One outcome category in an operation plan, sent once rather than per file."""

    key: str
    tone: PlanTone
    label: str
    count: int
    active: bool = False


class PlanFileEntry(BaseModel):
    """One file in an operation plan, referencing ``OperationPlan.legend`` by ``effect``."""

    name: str
    effect: str
    #: Set only when this file's text differs from the legend entry's label.
    text: str | None = None


class OperationPlan(BaseModel):
    """What an operation will do to the scoped files before it runs."""

    problem: str | None = None
    files: list[PlanFileEntry] = Field(default_factory=list)
    legend: list[PlanLegendEntry] = Field(default_factory=list)
    action_count: int = 0
    makes: int = 0
    generates: bool = False
    verb: str | None = None
    note: str | None = None


class OperationRequest(BaseModel):
    """Body accepted by generic ``POST /operations/{id}/{plan,start,sample}`` routes."""

    paths: list[str] | None = Field(
        default=None,
        min_length=1,
        description=(
            "Absolute media paths to limit the operation to. Omit to process the full folder; "
            "an empty list is refused."
        ),
    )
    settings: dict[str, Any] = Field(
        default_factory=dict,
        description="Operation-specific settings validated against the operation's schema.",
    )


class OperationCatalogEntry(BaseModel):
    """Server-owned metadata for one registered operation."""

    id: OperationId
    label: str
    undo_kind: UndoKind
    undo_note: str
    needs: ServiceNeed | None = None
    step_eligible: bool = True
    step_last: bool = False
    sample_mode: SampleMode = "none"


class OperationCatalogResponse(BaseModel):
    operations: list[OperationCatalogEntry] = Field(default_factory=list)
