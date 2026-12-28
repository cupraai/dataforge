"""Timeline exports run as isolated direct operations through ``engine.start_direct``."""

from __future__ import annotations

import logging
import math
import os
import re
import tempfile
from contextlib import suppress
from dataclasses import dataclass
from pathlib import Path
from time import monotonic
from typing import TYPE_CHECKING

from pydantic import BaseModel

from dataforge.assets.changes import Changes, Direction, FileChange
from dataforge.assets.companions import CompanionRegistry
from dataforge.assets.constants import GALLERY_EXTENSIONS
from dataforge.assets.media_cache import MediaCache
from dataforge.assets.probe.video import probe_stream_color
from dataforge.engine.direct import DirectPrepared, DirectRunContext
from dataforge.engine.operation import (
    DirectLimits,
    Operation,
    PlanContext,
    Run,
    RunContext,
    RunResult,
    RunStats,
    Scope,
    Verdict,
)
from dataforge.engine.wire import NotificationVariant, OperationPlan, run_progress_payload
from dataforge.modules.captions.files import caption_path_for
from dataforge.modules.editing.audio_effects import audio_proxy, needs_proxy
from dataforge.modules.timeline.constants import (
    VIDEO_PROJECT_EXPORT_EXTENSION,
    VIDEO_PROJECT_EXPORT_TEMP_SUFFIX,
    VIDEO_PROJECT_RANGE_EXPORT_TAG,
)
from dataforge.modules.timeline.project import (
    MAX_NUMBERED_NAMES,
    now_iso,
    numbered_name,
    resolve_project_source_path,
    serialize_project,
    snapshot_path_for,
    source_states,
    used_source_ids,
)
from dataforge.modules.timeline.render import SoundSource, build_mix_measure, build_render
from dataforge.modules.timeline.wire import (
    VideoProject,
    VideoProjectClip,
    VideoProjectExportSpan,
    VideoProjectExportState,
    VideoProjectExportStatus,
)
from dataforge.platform.ffmpeg.binary import ffmpeg_path
from dataforge.platform.ffmpeg.loudness import build_file_measure, parse_loudness
from dataforge.platform.ffmpeg.run import FfmpegCancelled, ShouldCancel, run_ffmpeg
from dataforge.platform.files.publish import unlink_quietly

if TYPE_CHECKING:
    from dataforge.engine.manager import JobManager

logger = logging.getLogger(__name__)

TIMELINE_EXPORT_OPERATION_ID = "timeline_export"
FFMPEG_MISSING_MESSAGE = "ffmpeg is required to export a video"
EXPORT_TIMEOUT_SECONDS = 6 * 3600
EVENT_MIN_INTERVAL_SECONDS = 0.25
#: Finished exports kept for a tab that comes back to ask how they went.
MAX_FINISHED_EXPORTS = 20

_PROGRESS_SCALE = 10_000
_UNSAFE_NAME = re.compile(r'[<>:"/\\|?*\x00-\x1f]')


class TimelineExportSettings(BaseModel):
    """Settings carried by the direct ``timeline_export`` operation."""

    project: VideoProject
    project_path: str | None = None
    span: VideoProjectExportSpan | None = None


class TimelineExportDetails(BaseModel):
    """Export-specific facts stored on ``Run.details`` for listing and completion."""

    output_path: str
    output_name: str
    project_name: str
    project_path: str | None = None
    loudness_lufs: float | None = None
    true_peak_db: float | None = None


@dataclass(frozen=True)
class _PreparedExport:
    executable: str
    frozen: VideoProject
    details: TimelineExportDetails
    started_at: str


def clip_sound_source(
    executable: str,
    *,
    should_cancel: ShouldCancel | None = None,
    media_cache: MediaCache,
) -> SoundSource:
    """A clip with noise reduction reads the proxy its preview played, so both hear one render."""

    def sound(path: Path, clip: VideoProjectClip) -> Path:
        strength = clip.audio_effects.noise_reduction
        if not needs_proxy(strength):
            return path
        return audio_proxy(
            executable,
            path,
            noise_reduction=strength,
            should_cancel=should_cancel,
            media_cache=media_cache,
        )

    return sound


def sanitize_output_stem(requested: str, fallback: str) -> str:
    """The stem of a requested filename; any extension given is dropped, the export is MP4."""
    name = _UNSAFE_NAME.sub("-", requested.strip()).strip(" .")
    stem = Path(name).stem if Path(name).suffix.lower() in GALLERY_EXTENSIONS else name
    return stem.strip(" .") or fallback


def default_output_stem(project: VideoProject, span: VideoProjectExportSpan | None) -> str:
    """The project's name; a part says so, or it would be taken for the whole edit."""
    stem = sanitize_output_stem(project.name, "video")
    return stem + VIDEO_PROJECT_RANGE_EXPORT_TAG if span else stem


def finished_notice(state: VideoProjectExportState) -> tuple[str, NotificationVariant]:
    """How a finished export is announced: with its measured sound, a clipped one as a warning."""
    message = f"Exported {state.output_name}"
    if state.true_peak_db is None:
        return message, "success"
    if state.true_peak_db >= 0:
        return (
            f"{message}. Its sound peaks at {state.true_peak_db:+.1f} dB and can distort: "
            "limit the peaks, or lower a track.",
            "warning",
        )
    loudness = "" if state.loudness_lufs is None else f"{state.loudness_lufs:.1f} LUFS, "
    return f"{message}. {loudness}peak {state.true_peak_db:.1f} dB", "success"


def name_is_taken(
    folder: Path, name: str, reserved: set[str], *, companions: CompanionRegistry
) -> bool:
    """Taken by a file, a sidecar such a file would own, or a file of its stem."""
    if os.path.normcase(name) in reserved:
        return True
    target = folder / name
    if target.exists() or snapshot_path_for(target).exists():
        return True
    if len(companions.media_group_paths(target)) > 1:
        return True
    stem = os.path.normcase(target.stem)
    try:
        entries = list(folder.iterdir())
    except OSError:
        return True
    return any(
        os.path.normcase(entry.stem) == stem and entry.suffix.lower() in GALLERY_EXTENSIONS
        for entry in entries
    )


def allocate_output_name(
    folder: Path, stem: str, reserved: set[str], *, companions: CompanionRegistry
) -> str:
    for index in range(1, MAX_NUMBERED_NAMES + 1):
        name = numbered_name(stem, index, VIDEO_PROJECT_EXPORT_EXTENSION)
        if not name_is_taken(folder, name, reserved, companions=companions):
            return name
    raise ValueError("No free name is left for another export of this project")


def check_sources(folder: Path, project: VideoProject) -> None:
    """Refuses a timeline using a missing or changed file."""
    used = used_source_ids(project)
    names = {source.id: source.name for source in project.sources}
    problems = [
        f"{names[status.source_id]} is {status.state}"
        for status in source_states(folder, project)
        if status.source_id in used and status.state != "ok"
    ]
    if project.export.copy_caption and project.initial_source_id is not None:
        initial_name = names.get(project.initial_source_id)
        if initial_name is not None:
            resolve_project_source_path(folder, initial_name)
    if problems:
        raise ValueError(
            "Relink or accept these sources before exporting: " + "; ".join(sorted(problems))
        )


def sweep_export_leftovers(folder: Path, running_outputs: set[str]) -> None:
    """A temp file whose export is no longer running was left by a crash or a hard kill."""
    with suppress(OSError):
        for leftover in folder.glob(f"*{VIDEO_PROJECT_EXPORT_TEMP_SUFFIX}"):
            owner = leftover.with_name(leftover.name.removesuffix(VIDEO_PROJECT_EXPORT_TEMP_SUFFIX))
            if os.path.normcase(str(owner)) not in running_outputs:
                unlink_quietly(leftover)


def _publish_export_claimed(
    folder: Path,
    project: VideoProject,
    temp_path: Path,
    output: Path,
    snapshot: Path,
    caption: Path,
    change: FileChange,
) -> None:
    """Validate targets, publish MP4 first with rollback, then commit snapshot and caption."""
    if snapshot.exists():
        raise FileExistsError(f"{snapshot.name} already exists")
    caption_bytes: bytes | None = None
    if project.export.copy_caption:
        initial = next((s for s in project.sources if s.id == project.initial_source_id), None)
        source_media = (
            resolve_project_source_path(folder, initial.name) if initial is not None else None
        )
        source_caption = caption_path_for(source_media) if source_media is not None else None
        if source_caption is not None and source_caption.is_file():
            if caption.exists():
                raise FileExistsError(f"{caption.name} already exists")
            caption_bytes = source_caption.read_bytes()

    snapshot_bytes = serialize_project(project).encode("utf-8")
    change.create(output, temp_path, rollback_on_abort=True)
    # Pre-plan post-commit writes so crash recovery finishes forward once snapshot lands.
    change.plan_write(snapshot, snapshot_bytes, commit_point=True)
    if caption_bytes is not None:
        change.plan_write(caption, caption_bytes)
    try:
        change.write(snapshot, snapshot_bytes, commit_point=True)
    except Exception:
        if not snapshot.exists() and output.exists():
            with suppress(Exception):
                change.remove(output)
        raise
    if caption_bytes is not None:
        change.write(caption, caption_bytes)


def _finite(value: float) -> float | None:
    """Silence measures -inf, which JSON cannot carry; it reads as no measurement."""
    return value if math.isfinite(value) else None


def _publish_export_event(ctx: RunContext, state: VideoProjectExportState) -> None:
    if ctx.events is None or ctx.revisions is None:
        return
    ctx.events.publish(
        run_progress_payload(
            kind="export",
            id=state.id,
            operation=TIMELINE_EXPORT_OPERATION_ID,
            revision=ctx.revisions.next(),
            status=state.status,
            folder=state.folder,
            target=state.output_path,
            progress=state.progress,
            error=state.error,
            export=state.model_dump(),
        )
    )


def export_state_from_run(run: Run) -> VideoProjectExportState:
    """Project a direct ``timeline_export`` ``Run`` onto ``VideoProjectExportState``."""
    if not isinstance(run.details, TimelineExportDetails):
        raise TypeError(f"Run {run.id} does not carry TimelineExportDetails")
    if run.status in ("queued", "running"):
        status: VideoProjectExportStatus = "running"
    elif run.status == "completed":
        status = "completed"
    elif run.status == "cancelled":
        status = "cancelled"
    else:
        status = "failed"
    if status == "completed":
        progress = 1.0
    elif run.total > 0:
        progress = min(0.99, max(0.0, run.processed / run.total))
    else:
        progress = 0.0
    return VideoProjectExportState(
        id=run.id,
        folder=run.folder,
        status=status,
        progress=progress,
        output_path=run.details.output_path,
        output_name=run.details.output_name,
        project_name=run.details.project_name,
        project_path=run.details.project_path,
        error=run.error,
        started_at=run.started_at or run.created_at,
        finished_at=run.finished_at,
        loudness_lufs=run.details.loudness_lufs,
        true_peak_db=run.details.true_peak_db,
    )


def _measure_output(
    executable: str, media: Path, *, should_cancel: ShouldCancel
) -> tuple[float | None, float | None]:
    """What the delivered file measures; an unmeasurable file is still a finished export."""
    try:
        loudness = parse_loudness(
            run_ffmpeg(
                build_file_measure(executable, media),
                should_cancel=should_cancel,
                timeout=EXPORT_TIMEOUT_SECONDS,
            )
        )
    except FfmpegCancelled:
        raise
    except Exception:
        logger.warning("Could not measure the loudness of %s", media.name, exc_info=True)
        return None, None
    if loudness is None:
        return None, None
    return _finite(loudness.integrated_lufs), _finite(loudness.true_peak_db)


def _timeline_export_plan(
    _ctx: PlanContext, _scope: Scope, _settings: TimelineExportSettings
) -> OperationPlan:
    return OperationPlan()


def _timeline_export_verdict(_stats: RunStats, _generates: bool) -> Verdict:
    return Verdict(status="completed", lets_next_start=True)


def _prepare_timeline_export(
    ctx: RunContext, scope: Scope, settings: TimelineExportSettings
) -> DirectPrepared:
    """Validate sources and atomically reserve an unused output filename inside the request."""
    executable = ffmpeg_path()
    if not executable:
        raise RuntimeError(FFMPEG_MISSING_MESSAGE)
    if not settings.project.clips:
        raise ValueError("The timeline is empty, so there is nothing to export")
    check_sources(scope.folder, settings.project)

    active = ctx.active_runs() if isinstance(ctx, DirectRunContext) else []
    running_outputs: set[str] = set()
    reserved: set[str] = set()
    folder_key = os.path.normcase(str(scope.folder))
    for run in active:
        if isinstance(run.details, TimelineExportDetails):
            running_outputs.add(os.path.normcase(run.details.output_path))
            if os.path.normcase(run.folder) == folder_key:
                reserved.add(os.path.normcase(run.details.output_name))

    sweep_export_leftovers(scope.folder, running_outputs)
    stem = sanitize_output_stem(
        settings.project.export.filename,
        default_output_stem(settings.project, settings.span),
    )
    assert ctx.changes is not None
    name = allocate_output_name(scope.folder, stem, reserved, companions=ctx.changes.companions)
    frozen = settings.project.model_copy(
        deep=True,
        update={"export": settings.project.export.model_copy(update={"filename": name})},
    )
    details = TimelineExportDetails(
        output_path=str(scope.folder / name),
        output_name=name,
        project_name=settings.project.name,
        project_path=settings.project_path,
    )
    payload = _PreparedExport(
        executable=executable,
        frozen=frozen,
        details=details,
        started_at=now_iso(),
    )
    return DirectPrepared(payload=payload, details=details)


def _run_timeline_export(
    ctx: RunContext,
    scope: Scope,
    settings: TimelineExportSettings,
    prepared: object,
) -> RunResult:
    if not isinstance(prepared, _PreparedExport):
        raise TypeError("timeline_export requires prepared export state")

    folder = scope.folder
    project = prepared.frozen
    executable = prepared.executable
    span = settings.span
    details = prepared.details
    output = Path(details.output_path)
    temp_path = output.with_name(f"{output.name}{VIDEO_PROJECT_EXPORT_TEMP_SUFFIX}")
    published_at = 0.0
    plan_duration = [0.0]

    def build_state(
        status: VideoProjectExportStatus,
        *,
        progress: float = 0.0,
        error: str | None = None,
        finished_at: str | None = None,
    ) -> VideoProjectExportState:
        return VideoProjectExportState(
            id=ctx.run_id,
            folder=str(folder),
            status=status,
            progress=progress,
            output_path=details.output_path,
            output_name=details.output_name,
            project_name=details.project_name,
            project_path=details.project_path,
            error=error,
            started_at=prepared.started_at,
            finished_at=finished_at,
            loudness_lufs=details.loudness_lufs,
            true_peak_db=details.true_peak_db,
        )

    def on_progress(seconds: float) -> None:
        nonlocal published_at
        if ctx.should_cancel():
            return
        duration = max(plan_duration[0], 1e-6)
        progress = min(0.99, max(0.0, seconds / duration))
        if ctx.on_progress is not None:
            ctx.on_progress(
                str(output),
                output.name,
                round(progress * _PROGRESS_SCALE),
                _PROGRESS_SCALE,
                {},
            )
        now = monotonic()
        if now - published_at >= EVENT_MIN_INTERVAL_SECONDS:
            published_at = now
            _publish_export_event(ctx, build_state("running", progress=progress))

    published_at = monotonic()
    _publish_export_event(ctx, build_state("running", progress=0.0))

    assert ctx.media_cache is not None
    sound_source = clip_sound_source(
        executable, should_cancel=ctx.should_cancel, media_cache=ctx.media_cache
    )
    snapshot = snapshot_path_for(output)
    caption = caption_path_for(output)
    claim_paths = [output] if span is not None else [output, snapshot, caption]
    direction: Direction = "create" if span is not None else "replace"
    assert ctx.changes is not None
    active_changes: Changes = ctx.changes
    try:
        with (
            active_changes.begin(
                claim_paths, "export", run_id=ctx.run_id, direction=direction
            ) as change,
            tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as workspace,
        ):
            measured = None
            if project.export.audio_level == "normalize":
                log = run_ffmpeg(
                    build_mix_measure(
                        project,
                        folder,
                        executable=executable,
                        workspace=Path(workspace),
                        span=span,
                        sound_source=sound_source,
                    ),
                    should_cancel=ctx.should_cancel,
                    timeout=EXPORT_TIMEOUT_SECONDS,
                    cwd=Path(workspace),
                )
                loudness = parse_loudness(log)
                if loudness is None:
                    raise RuntimeError("The mix's loudness could not be measured")
                measured = loudness.integrated_lufs
            plan = build_render(
                project,
                folder,
                temp_path,
                settings=project.export,
                executable=executable,
                workspace=Path(workspace),
                probe_color=lambda path: probe_stream_color(executable, path),
                measured_lufs=measured,
                span=span,
                sound_source=sound_source,
            )
            plan_duration[0] = plan.duration
            run_ffmpeg(
                plan.command,
                should_cancel=ctx.should_cancel,
                on_progress=on_progress,
                timeout=EXPORT_TIMEOUT_SECONDS,
                cwd=Path(workspace),
            )
            if ctx.should_cancel():
                raise FfmpegCancelled
            loudness_lufs, true_peak_db = _measure_output(
                executable, temp_path, should_cancel=ctx.should_cancel
            )
            details = details.model_copy(
                update={"loudness_lufs": loudness_lufs, "true_peak_db": true_peak_db}
            )
            if isinstance(ctx, DirectRunContext):
                ctx.update_details(details)
            if span is None:
                _publish_export_claimed(
                    folder, project, temp_path, output, snapshot, caption, change
                )
            else:
                change.create(output, temp_path)
    except FfmpegCancelled:
        unlink_quietly(temp_path)
        _publish_export_event(ctx, build_state("cancelled", finished_at=now_iso()))
        # A cancel was the user's own doing, so it is not announced.
        raise
    except Exception as exc:
        unlink_quietly(temp_path)
        error_text = str(exc) or exc.__class__.__name__
        logger.warning("Export of %s failed", output.name, exc_info=True)
        _publish_export_event(ctx, build_state("failed", error=error_text, finished_at=now_iso()))
        if ctx.db is not None and ctx.events is not None:
            from dataforge.engine.notifications import NotificationService

            with suppress(Exception):
                NotificationService(db=ctx.db, events=ctx.events).record(
                    f"Export of {details.output_name} failed: {error_text}",
                    "danger",
                    source="job",
                    job_id=ctx.run_id,
                )
        raise
    finally:
        unlink_quietly(temp_path)

    completed = build_state("completed", progress=1.0, finished_at=now_iso())
    _publish_export_event(ctx, completed)
    if ctx.db is not None and ctx.events is not None:
        from dataforge.engine.notifications import NotificationService

        with suppress(Exception):
            NotificationService(db=ctx.db, events=ctx.events).record(
                *finished_notice(completed), source="job", job_id=ctx.run_id
            )
    return RunResult(
        total=_PROGRESS_SCALE,
        processed=_PROGRESS_SCALE,
        stats={"success": 1},
        details=details,
    )


TIMELINE_EXPORT_OPERATION: Operation[TimelineExportSettings] = Operation(
    id=TIMELINE_EXPORT_OPERATION_ID,
    label="Export video",
    settings=TimelineExportSettings,
    plan=_timeline_export_plan,
    prepare=_prepare_timeline_export,
    run=_run_timeline_export,
    verdict=_timeline_export_verdict,
    direct=DirectLimits(active=None, per_target=None, remembered=MAX_FINISHED_EXPORTS),
    thread_prefix="video-export",
)


def start_export(
    folder: Path,
    project: VideoProject,
    project_path: Path | None,
    span: VideoProjectExportSpan | None = None,
    *,
    engine: JobManager,
) -> VideoProjectExportState:
    """Start a timeline export via ``engine.start_direct`` and return its initial state."""
    settings = TimelineExportSettings(
        project=project,
        project_path=str(project_path) if project_path else None,
        span=span,
    )
    run = engine.start_direct(TIMELINE_EXPORT_OPERATION_ID, folder, settings)
    return export_state_from_run(run)


def list_exports(
    folder: Path | None = None,
    *,
    engine: JobManager,
) -> list[VideoProjectExportState]:
    """List active and remembered timeline exports newest first."""
    runs = engine.list_direct(TIMELINE_EXPORT_OPERATION_ID, folder=folder)
    return [export_state_from_run(run) for run in runs]


def cancel_export(
    export_id: str,
    *,
    engine: JobManager,
) -> VideoProjectExportState | None:
    """Request cancellation of a timeline export, returning None if unknown."""
    existing = engine.get(export_id)
    if (
        existing is None
        or not existing.direct
        or existing.operation != TIMELINE_EXPORT_OPERATION_ID
    ):
        return None
    cancelled = engine.cancel(export_id)
    if cancelled is None:
        return None
    state = export_state_from_run(cancelled)
    if existing.status == "queued" and cancelled.status == "cancelled":
        # Thread had not entered _run_timeline_export yet; broadcast the terminal event here.
        engine._events.publish(
            run_progress_payload(
                kind="export",
                id=state.id,
                operation=TIMELINE_EXPORT_OPERATION_ID,
                revision=engine._revisions.next(),
                status=state.status,
                folder=state.folder,
                target=state.output_path,
                progress=state.progress,
                error=state.error,
                export=state.model_dump(),
            )
        )
    return state
