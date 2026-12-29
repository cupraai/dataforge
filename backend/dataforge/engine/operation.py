"""Operation contracts, protocols, and shared ``per_file`` / ``build_plan`` helpers."""

from __future__ import annotations

import os
from collections.abc import Callable, Hashable, Mapping, Sequence
from contextlib import AbstractContextManager
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal, Protocol

from pydantic import BaseModel

from dataforge.assets.changes import Changes
from dataforge.assets.claims import ClaimActivity, ClaimRegistry
from dataforge.assets.media_cache import MediaCache
from dataforge.engine.outcome import DEFAULT_OUTCOME_RULES, OutcomeRules, OutcomeRulesMap
from dataforge.engine.runner import (
    FileOutcome,
    ProgressCallback,
    ShouldCancel,
    StepCallback,
    run_media_job,
)
from dataforge.engine.wire import (
    JobStatus,
    OperationPlan,
    PlanFileEntry,
    PlanLegendEntry,
    PlanTone,
    SampleMode,
    ServiceNeed,
    UndoKind,
)
from dataforge.platform.compute import ComputeExecutor
from dataforge.platform.db import Database
from dataforge.platform.events import EventHub
from dataforge.platform.files.trash import TrashService
from dataforge.platform.revisions import RevisionCounter
from dataforge.platform.settings import EffectiveSettings

type Resource = Literal["cpu", "vision", "comfy"]
type ServiceState = Literal["ready", "checking", "offline", "unconfigured"]
type RunStats = dict[str, int]
type UndoRecords = list[dict[str, object]]
type UndoOutcome = tuple[dict[str, object], UndoRecords]
type SlotAcquirer = Callable[[Resource], AbstractContextManager[None]]
type UndoJournal = Callable[[dict[str, object]], None]
type ThinkingRecorder = Callable[[str], None]

_UNDO_KIND_NOTES: dict[UndoKind, str] = {
    "undo": "Can be undone from Activity",
    "originals": "Originals are kept",
    "irreversible": "Cannot be undone",
    "none": "Captions and media stay as they are",
}


def undo_note_for(kind: UndoKind) -> str:
    return _UNDO_KIND_NOTES[kind]


def no_files(_settings: object) -> frozenset[str]:
    return frozenset()


def never(_settings: object) -> bool:
    return False


def no_label(_settings: object) -> str | None:
    return None


def _utc_now() -> str:
    return datetime.now(tz=UTC).isoformat()


@dataclass(frozen=True)
class Scope:
    folder: Path
    #: ``None`` means the whole folder.
    files: list[Path] | None = None
    #: Raw path strings as sent by the caller, kept for resuming a chain.
    requested: list[str] | None = None
    #: True when running as a workflow step (e.g. ComfyUI may only edit, never generate).
    as_step: bool = False


@dataclass(frozen=True)
class DirectLimits:
    #: Max concurrent active runs of this operation across all targets (e.g. fills: 4).
    active: int | None = None
    #: Max concurrent active runs per target path (e.g. fills: 1, exports: None).
    per_target: int | None = 1
    #: Finished runs kept in memory for late queries.
    remembered: int = 20


@dataclass(frozen=True, slots=True)
class FolderFile:
    """Lightweight view of one media entry returned by :class:`FolderView`."""

    name: str
    path: Path
    media_type: str
    mtime: float
    mtime_ns: int
    size: int
    has_backup: bool = False
    duration: float | None = None
    width: int | None = None
    height: int | None = None


class FolderView(Protocol):
    @property
    def folder(self) -> Path: ...

    def files(self, scope: Scope) -> list[FolderFile]: ...

    def resolve_paths(self, requested: list[str] | None) -> list[Path] | None: ...

    def duration_of(self, item: FolderFile) -> float | None: ...

    def dimensions_of(self, item: FolderFile) -> tuple[int, int] | None: ...


@dataclass(frozen=True)
class PlanPresetInfo:
    """Metadata about one ComfyUI preset needed for server-side operation planning."""

    name: str
    generates: bool | None = None
    source_kind: Literal["image", "video"] | None = None
    accepts_prompt: bool | None = None
    accepts_loras: bool | None = None
    custom_input_kinds: Mapping[str, str] = field(default_factory=dict)


@dataclass(frozen=True)
class PlanServices:
    """External service readiness and server-owned prerequisites for ``Operation.plan``."""

    vision: ServiceState = "unconfigured"
    comfy: ServiceState = "unconfigured"
    comfy_presets: Mapping[str, PlanPresetInfo] = field(default_factory=dict)
    watermark_image_ready: bool = False

    def state(self, service: ServiceNeed) -> ServiceState:
        return self.vision if service == "vision" else self.comfy

    def is_ready(self, service: ServiceNeed) -> bool:
        return self.state(service) == "ready"


@dataclass(frozen=True)
class PlanContext:
    folder_view: FolderView
    settings: EffectiveSettings
    services: PlanServices = field(default_factory=PlanServices)


@dataclass
class RunContext:
    run_id: str
    changes: Changes
    compute: ComputeExecutor
    settings: EffectiveSettings
    should_cancel: ShouldCancel
    on_progress: ProgressCallback | None
    slot: SlotAcquirer
    undo_journal: UndoJournal
    thinking_recorder: ThinkingRecorder
    events: EventHub
    media_cache: MediaCache
    claims: ClaimRegistry
    db: Database
    revisions: RevisionCounter
    trash: TrashService
    tab: str | None = None
    folder_view: FolderView | None = None
    on_step: StepCallback | None = None


@dataclass(frozen=True)
class Verdict:
    status: JobStatus
    error: str | None = None
    warning: str | None = None
    lets_next_start: bool = True


@dataclass(frozen=True)
class RunResult:
    total: int = 0
    processed: int = 0
    stats: dict[str, int] = field(default_factory=dict)
    results: list[dict[str, object]] = field(default_factory=list)
    details: BaseModel | None = None
    error: str | None = None


@dataclass
class Run:
    id: str
    operation: str
    folder: str
    target: str | None = None
    status: JobStatus = "queued"
    total: int = 0
    processed: int = 0
    current_file: str | None = None
    current_name: str | None = None
    stats: dict[str, int] = field(default_factory=dict)
    results: list[dict[str, object]] = field(default_factory=list)
    error: str | None = None
    warning: str | None = None
    created_at: str = field(default_factory=_utc_now)
    started_at: str | None = None
    finished_at: str | None = None
    revision: int = 0
    details: BaseModel | None = None
    tab: str | None = None
    direct: bool = False


@dataclass(frozen=True)
class SettingsMemory[S: BaseModel]:
    """What the dialog remembers per folder (or per preset), and how it loads/saves it."""

    response: type[BaseModel]
    load: Callable[[Database, str], BaseModel]
    save: Callable[[Database, str, S], None]
    folder_keys: Callable[[Database], set[str]] | None = None
    forget_folders: Callable[[Database], None] | None = None


@dataclass(frozen=True)
class Operation[S: BaseModel]:
    id: str
    label: str
    settings: type[S]
    plan: Callable[[PlanContext, Scope, S], OperationPlan]
    run: Callable[[RunContext, Scope, S, object], RunResult]
    verdict: Callable[[RunStats, bool], Verdict]
    prepare: Callable[[RunContext, Scope, S], object] | None = None
    sample: Callable[[RunContext, Scope, S], BaseModel] | None = None
    sample_response: type[BaseModel] | None = None
    sample_mode: SampleMode = "none"
    memory: SettingsMemory[S] | None = None
    step_settings: type[BaseModel] | None = None
    step_last: bool = False
    undo: Callable[[UndoRecords, Changes], UndoOutcome] | None = None
    undo_kind: UndoKind = "none"
    needs: ServiceNeed | None = None
    prepare_plan: Callable[[PlanServices], PlanServices] | None = None
    slot: Resource | None = None
    instruction_files: Callable[[S], frozenset[str]] = no_files
    generates: Callable[[S], bool] = never
    run_label: Callable[[S], str | None] = no_label
    direct: DirectLimits | None = None
    #: False for a queued operation that its own workspace starts, such as Studio's renders.
    in_menus: bool = True
    #: Outcome rules for derived ``JobResponse`` fields.
    outcome_rules: OutcomeRules = DEFAULT_OUTCOME_RULES
    thread_prefix: str = ""

    def __post_init__(self) -> None:
        if self.sample is None:
            if self.sample_mode != "none":
                raise ValueError(
                    f"Operation {self.id!r} sets sample_mode={self.sample_mode!r} without sample"
                )
            if self.sample_response is not None:
                raise ValueError(f"Operation {self.id!r} sets sample_response without sample")
        elif self.sample_mode == "none":
            object.__setattr__(self, "sample_mode", "manual")


class Catalog(Protocol):
    def get(self, operation_id: str) -> Operation[Any]: ...

    def maybe_get(self, operation_id: str) -> Operation[Any] | None: ...

    def all(self) -> tuple[Operation[Any], ...]: ...

    def queued_operations(self) -> tuple[Operation[Any], ...]: ...

    def menu_operations(self) -> tuple[Operation[Any], ...]: ...

    def register(self, operation: Operation[Any]) -> None: ...

    def labels(self) -> Mapping[str, str]: ...

    def outcome_rules(self) -> OutcomeRulesMap: ...


@dataclass(frozen=True)
class PlanOutcome:
    """One legend row used by :func:`build_plan`."""

    key: str
    tone: PlanTone
    label: str
    active: bool = False
    #: Omitted from the legend while its count is 0.
    rare: bool = False


AUDIO_OUTCOME = PlanOutcome(key="audio", tone="dim", label="Skip, audio", rare=True)

_NON_MEDIA_FOR_JOBS = frozenset({"audio"})
_IS_WINDOWS = os.name == "nt"
_DEFAULT_NORMCASE = os.path.normcase
_PLAN_FILE_FIELDS_SET = frozenset({"name", "effect", "text"})


def make_plan_file_entry(name: str, effect: str, text: str | None) -> PlanFileEntry:
    entry = PlanFileEntry.__new__(PlanFileEntry)
    entry.__dict__ = {"name": name, "effect": effect, "text": text}
    object.__setattr__(entry, "__pydantic_fields_set__", _PLAN_FILE_FIELDS_SET)
    object.__setattr__(entry, "__pydantic_extra__", None)
    object.__setattr__(entry, "__pydantic_private__", None)
    return entry


def caption_stem_key(item: FolderFile) -> str:
    """Case-normalized caption stem key for operations whose sidecar is shared across stems."""
    name = item.name
    dot = name.rfind(".")
    stem = name[:dot] if dot > 0 else name
    return os.path.normcase(stem)


def build_plan(
    items: Sequence[FolderFile],
    outcomes: Sequence[PlanOutcome],
    classify: Callable[[FolderFile], str | tuple[str, str | None]],
    *,
    problem: str | None = None,
    verb: str | None = None,
    note: str | None = None,
    include_audio_bucket: bool = True,
    shared_stem: bool = False,
    count_by: Callable[[FolderFile], Hashable | None] | None = None,
    deduplicate_legend: bool = True,
) -> OperationPlan:
    """Classify each file once and send the legend once rather than per file.

    When ``shared_stem=True`` or ``count_by`` is provided, every file still receives its own tick
    in ``plan.files`` while items sharing a non-``None`` group key count once toward
    ``action_count`` (and toward legend counts unless ``deduplicate_legend=False``).
    """
    if shared_stem and count_by is not None:
        raise ValueError("Pass either shared_stem=True or count_by, not both")
    fast_stem = shared_stem and os.path.normcase is _DEFAULT_NORMCASE
    group_fn = None if fast_stem else (caption_stem_key if shared_stem else count_by)

    all_outcomes = (*outcomes, AUDIO_OUTCOME) if include_audio_bucket else tuple(outcomes)
    counts: dict[str, int] = {entry.key: 0 for entry in all_outcomes}
    active_keys = frozenset(entry.key for entry in all_outcomes if entry.active)
    seen_groups: set[Hashable] = set()
    make_entry = make_plan_file_entry
    is_windows = _IS_WINDOWS

    file_entries: list[PlanFileEntry] = []
    append_entry = file_entries.append
    action_count = 0
    for item in items:
        if include_audio_bucket and item.media_type in _NON_MEDIA_FOR_JOBS:
            effect = AUDIO_OUTCOME.key
            counts[effect] = counts.get(effect, 0) + 1
            append_entry(make_entry(item.name, effect, None))
            continue

        classified = classify(item)
        if isinstance(classified, tuple):
            effect, text = classified
        else:
            effect, text = classified, None
        name = item.name
        append_entry(make_entry(name, effect, text))

        if fast_stem:
            dot = name.rfind(".")
            stem = name[:dot] if dot > 0 else name
            group_key: Hashable | None = stem.lower() if is_windows else stem
        elif group_fn is not None:
            group_key = group_fn(item)
        else:
            group_key = None

        if group_key is None or group_key not in seen_groups:
            if group_key is not None:
                seen_groups.add(group_key)
            counts[effect] = counts.get(effect, 0) + 1
            if effect in active_keys:
                action_count += 1
        elif not deduplicate_legend:
            counts[effect] = counts.get(effect, 0) + 1

    legend = [
        PlanLegendEntry.model_construct(
            key=entry.key,
            tone=entry.tone,
            label=entry.label,
            count=counts[entry.key],
            active=entry.active,
        )
        for entry in all_outcomes
        if counts[entry.key] > 0 or not entry.rare
    ]
    return OperationPlan.model_construct(
        problem=problem,
        files=file_entries,
        legend=legend,
        action_count=action_count,
        makes=0,
        generates=False,
        verb=verb,
        note=note,
    )


def per_file[S: BaseModel](
    select: Callable[[RunContext, Scope, S], list[Path]],
    apply: Callable[[RunContext, Path, S, object], FileOutcome],
    *,
    activity: ClaimActivity | None = None,
    before: Callable[[RunContext, Scope, S], None] | None = None,
    initial_stats: Callable[[int], dict[str, int]] | None = None,
    processed_stat_keys: tuple[str, ...] | None = None,
) -> Callable[[RunContext, Scope, S, object], RunResult]:
    """Build an ``Operation.run`` implementation for file-by-file operations."""

    def run(ctx: RunContext, scope: Scope, settings: S, prepared: object) -> RunResult:
        media_files = select(ctx, scope, settings)
        if before is not None:
            before(ctx, scope, settings)
        stats = (
            initial_stats(len(media_files))
            if initial_stats is not None
            else {"total": len(media_files), "success": 0, "busy": 0, "cancelled": 0}
        )
        raw = run_media_job(
            scope.folder,
            media_files,
            stats=stats,
            process=lambda path: apply(ctx, path, settings, prepared),
            on_progress=ctx.on_progress,
            should_cancel=ctx.should_cancel,
            processed_stat_keys=processed_stat_keys,
            claim_activity=activity,
            claims=ctx.claims,
        )
        raw_stats = raw.get("stats")
        raw_results = raw.get("results")
        raw_total = raw.get("total")
        raw_processed = raw.get("processed")
        return RunResult(
            total=raw_total if isinstance(raw_total, int) else len(media_files),
            processed=raw_processed if isinstance(raw_processed, int) else 0,
            stats=dict(raw_stats) if isinstance(raw_stats, dict) else {},
            results=list(raw_results) if isinstance(raw_results, list) else [],
        )

    return run
