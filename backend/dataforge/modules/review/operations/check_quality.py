"""Check quality: judges each image and video at the size and rate AI-Toolkit trains it at."""

from __future__ import annotations

import math
from dataclasses import replace
from pathlib import Path

import numpy as np

from dataforge.assets.changes import Changes
from dataforge.assets.claims import MediaBusyError
from dataforge.assets.constants import MEDIA_EXTENSIONS, VIDEO_EXTENSIONS
from dataforge.assets.probe.video_frames import read_video_frames
from dataforge.engine.messages import count_stats, plural_message
from dataforge.engine.operation import (
    FolderFile,
    Operation,
    PlanContext,
    PlanOutcome,
    RunContext,
    RunResult,
    RunStats,
    Scope,
    SettingsMemory,
    Verdict,
    build_plan,
)
from dataforge.engine.outcome import DEFAULT_OUTCOME_RULES, finished_cleanly, warning_message
from dataforge.engine.runner import FileOutcome, ProgressCallback, ShouldCancel, run_media_job
from dataforge.engine.scope import filter_media_list, list_folder_media, require_folder
from dataforge.engine.wire import OperationPlan
from dataforge.modules.review.constants import (
    MAX_QUALITY_CLIP_SECONDS,
    MAX_QUALITY_RESOLUTION,
    MIN_QUALITY_RESOLUTION,
    TRAINER_IMAGE_EXTENSIONS,
)
from dataforge.modules.review.operation_settings import SETTINGS_STORES
from dataforge.modules.review.quality_checks import (
    VIDEO_SAMPLE_FRAMES,
    FrameRhythm,
    QualityTarget,
    check_image_file,
    check_video_parts,
)
from dataforge.modules.review.quality_findings import save_quality_findings
from dataforge.modules.review.quality_video import (
    SAMPLE_SPAN,
    ffmpeg_frames,
    open_clip,
    probe_video,
    read_timeline,
)
from dataforge.modules.review.wire import CheckQualityJobSettings, QualityFinding
from dataforge.platform.ffmpeg.binary import require_ffmpeg
from dataforge.platform.ffmpeg.run import FfmpegCancelled

FFMPEG_MISSING_MESSAGE = "FFmpeg was not found, so videos cannot be checked"


def list_check_quality_media(folder: Path) -> list[Path]:
    return list_folder_media(folder, MEDIA_EXTENSIONS, order="name")


def validate_check_quality_folder(folder: Path) -> None:
    require_folder(folder)
    if not list_check_quality_media(folder):
        raise ValueError("No supported images or videos found in folder")


def quality_target(settings: CheckQualityJobSettings) -> QualityTarget:
    return QualityTarget(
        resolution=settings.resolution,
        video_resolution=settings.video_resolution,
        fps=settings.fps,
        min_seconds=settings.min_seconds,
        max_seconds=settings.max_seconds,
    )


def _video_findings(
    media_path: Path, target: QualityTarget, ffmpeg: str, should_cancel: ShouldCancel | None
) -> list[QualityFinding]:
    probe = probe_video(ffmpeg, media_path)
    clip = open_clip(media_path, VIDEO_SAMPLE_FRAMES)
    if clip is None or clip.fps <= 0 or clip.frame_count <= 0:
        return check_video_parts(media_path, target, probe, None, None, None)
    if not clip.frames:
        start, end = SAMPLE_SPAN
        times = np.linspace(clip.seconds * start, clip.seconds * end, VIDEO_SAMPLE_FRAMES)
        clip = replace(clip, frames=ffmpeg_frames(ffmpeg, media_path, [float(t) for t in times]))
    try:
        timeline = read_timeline(ffmpeg, media_path, clip.fps, should_cancel)
    except RuntimeError:
        # A stream ffmpeg cannot finish decoding; the frames OpenCV read are still judged.
        timeline = None
    try:
        rhythm = FrameRhythm(read_video_frames(ffmpeg, media_path, should_cancel).starts)
    except RuntimeError, ValueError:
        rhythm = None
    return check_video_parts(media_path, target, probe, clip, timeline, rhythm)


def media_quality_findings(
    media_path: Path,
    target: QualityTarget,
    ffmpeg: str,
    should_cancel: ShouldCancel | None = None,
) -> list[QualityFinding]:
    """``ffmpeg`` is only read for a video."""
    if media_path.suffix.lower() in VIDEO_EXTENSIONS:
        return _video_findings(media_path, target, ffmpeg, should_cancel)
    return check_image_file(media_path, target)


def run_check_quality_job(
    folder: Path,
    *,
    on_progress: ProgressCallback | None = None,
    should_cancel: ShouldCancel | None = None,
    ffmpeg: str | None = None,
    selected_paths: list[Path] | None = None,
    changes: Changes,
    **settings: object,
) -> dict[str, object]:
    validate_check_quality_folder(folder)
    media_files = filter_media_list(list_check_quality_media(folder), selected_paths)
    target = quality_target(CheckQualityJobSettings.model_validate(settings))
    has_video = any(path.suffix.lower() in VIDEO_EXTENSIONS for path in media_files)
    resolved_ffmpeg = require_ffmpeg(ffmpeg, FFMPEG_MISSING_MESSAGE) if has_video else ""

    def process(media_path: Path) -> FileOutcome:
        try:
            stat = media_path.stat()
        except OSError as exc:
            return FileOutcome.counted("read_error", exc)
        try:
            findings = media_quality_findings(media_path, target, resolved_ffmpeg, should_cancel)
        except FfmpegCancelled:
            return FileOutcome.cancelled()
        try:
            save_quality_findings(
                media_path,
                findings,
                size=stat.st_size,
                mtime_ns=stat.st_mtime_ns,
                changes=changes,
            )
        except (OSError, MediaBusyError) as exc:
            return FileOutcome.counted("write_error", exc)
        if not findings:
            return FileOutcome.counted("success")
        unusable = any(finding.severity == "error" for finding in findings)
        return FileOutcome(
            status="success",
            stats={"success": 1, "flagged": 1, "unusable": int(unusable)},
            fields={"description": "; ".join(finding.message for finding in findings)},
        )

    # ``flagged`` and ``unusable`` are sub-stats of success, so they must not count as processed.
    return run_media_job(
        folder,
        media_files,
        stats={
            "total": len(media_files),
            "success": 0,
            "flagged": 0,
            "unusable": 0,
            "read_error": 0,
            "write_error": 0,
            "cancelled": 0,
        },
        process=process,
        on_progress=on_progress,
        should_cancel=should_cancel,
    )


def check_quality_error_message(stats: dict[str, int]) -> str | None:
    """Flagged files are the job's result, never a failure."""
    write_errors = count_stats(stats, "write_error")
    if write_errors:
        return plural_message(
            write_errors,
            "Failed to save the quality findings for 1 file.",
            "Failed to save the quality findings for {n} files.",
        )

    read_errors = count_stats(stats, "read_error")
    if read_errors == 0:
        return None
    return plural_message(
        read_errors,
        "Failed to check 1 file. It could not be opened.",
        "Failed to check {n} files. They could not be opened.",
    )


OUTCOME_RULES = DEFAULT_OUTCOME_RULES

_TRAINER_IMAGE_EXT_SET = frozenset(TRAINER_IMAGE_EXTENSIONS)

_QUALITY_OUTCOMES: tuple[PlanOutcome, ...] = (
    PlanOutcome(key="write", tone="run", label="Large enough", active=True),
    PlanOutcome(key="small", tone="attn", label="Below the training size", active=True),
    PlanOutcome(key="length", tone="attn", label="Clip too short or too long", active=True),
)


def _is_int_in_range(value: object, low: int, high: int) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and low <= value <= high


def _check_quality_problem(settings: CheckQualityJobSettings) -> str | None:
    if not _is_int_in_range(settings.resolution, MIN_QUALITY_RESOLUTION, MAX_QUALITY_RESOLUTION):
        return f"Image resolution must be {MIN_QUALITY_RESOLUTION} to {MAX_QUALITY_RESOLUTION} px."
    if not _is_int_in_range(
        settings.video_resolution, MIN_QUALITY_RESOLUTION, MAX_QUALITY_RESOLUTION
    ):
        return f"Video resolution must be {MIN_QUALITY_RESOLUTION} to {MAX_QUALITY_RESOLUTION} px."
    if (
        not math.isfinite(settings.min_seconds)
        or settings.min_seconds < 0
        or settings.min_seconds > MAX_QUALITY_CLIP_SECONDS
    ):
        return f"Shortest clip must be 0 to {MAX_QUALITY_CLIP_SECONDS:g} s."
    if (
        not math.isfinite(settings.max_seconds)
        or settings.max_seconds <= 0
        or settings.max_seconds > MAX_QUALITY_CLIP_SECONDS
    ):
        return f"Longest clip must be above 0 and at most {MAX_QUALITY_CLIP_SECONDS:g} s."
    if settings.min_seconds > settings.max_seconds:
        return "The shortest clip is longer than the longest."
    return None


def plan_check_quality(
    ctx: PlanContext, scope: Scope, settings: CheckQualityJobSettings
) -> OperationPlan:
    """Preview trainer resolution and clip length thresholds without decoding frames."""
    problem = _check_quality_problem(settings)
    items = ctx.folder_view.files(scope)
    image_area_floor = settings.resolution * settings.resolution * 0.92
    video_area_floor = settings.video_resolution * settings.video_resolution * 0.92
    min_seconds = settings.min_seconds
    max_seconds = settings.max_seconds
    dimensions_of = ctx.folder_view.dimensions_of
    duration_of = ctx.folder_view.duration_of

    def classify(item: FolderFile) -> str:
        is_video = item.media_type == "video"
        if not is_video:
            name = item.name
            dot = name.rfind(".")
            if dot <= 0 or name[dot:].lower() not in _TRAINER_IMAGE_EXT_SET:
                return "small"
        dims = dimensions_of(item)
        if dims is not None:
            width, height = dims
            if width and height:
                floor = video_area_floor if is_video else image_area_floor
                if width * height < floor:
                    return "small"
        if is_video:
            duration = duration_of(item)
            if duration is not None and (duration < min_seconds or duration > max_seconds):
                return "length"
        return "write"

    return build_plan(items, _QUALITY_OUTCOMES, classify, problem=problem)


def _prepare_check_quality(
    _ctx: RunContext, scope: Scope, _settings: CheckQualityJobSettings
) -> None:
    validate_check_quality_folder(scope.folder)


def _run_check_quality(
    ctx: RunContext,
    scope: Scope,
    settings: CheckQualityJobSettings,
    _prepared: object,
) -> RunResult:
    assert ctx.changes is not None
    raw = run_check_quality_job(
        scope.folder,
        on_progress=ctx.on_progress,
        should_cancel=ctx.should_cancel,
        selected_paths=scope.files,
        changes=ctx.changes,
        **settings.model_dump(),
    )
    raw_total = raw.get("total")
    raw_processed = raw.get("processed")
    raw_stats = raw.get("stats")
    raw_results = raw.get("results")
    return RunResult(
        total=raw_total if isinstance(raw_total, int) else 0,
        processed=raw_processed if isinstance(raw_processed, int) else 0,
        stats=dict(raw_stats) if isinstance(raw_stats, dict) else {},
        results=list(raw_results) if isinstance(raw_results, list) else [],
    )


def verdict_check_quality(stats: RunStats, _generates: bool) -> Verdict:
    error = check_quality_error_message(stats)
    if error is not None:
        return Verdict(status="failed", error=error, lets_next_start=False)
    rule_map = {"check_quality": OUTCOME_RULES}
    clean = finished_cleanly("check_quality", "completed", stats, rules=rule_map)
    warning = warning_message("check_quality", "completed", stats, rules=rule_map)
    return Verdict(status="completed", warning=warning, lets_next_start=clean)


CHECK_QUALITY_MEMORY: SettingsMemory[CheckQualityJobSettings] = SettingsMemory(
    response=CheckQualityJobSettings,
    load=lambda db, folder_key: SETTINGS_STORES["check_quality"].get(db, folder_key),
    save=lambda db, folder_key, settings: SETTINGS_STORES["check_quality"].save(
        db, folder_key, settings
    ),
    folder_keys=lambda db: SETTINGS_STORES["check_quality"].folder_keys(db),
    forget_folders=lambda db: SETTINGS_STORES["check_quality"].forget_folders(db),
)


CHECK_QUALITY_OPERATION: Operation[CheckQualityJobSettings] = Operation(
    id="check_quality",
    label="Check quality",
    settings=CheckQualityJobSettings,
    plan=plan_check_quality,
    prepare=_prepare_check_quality,
    run=_run_check_quality,
    verdict=verdict_check_quality,
    memory=CHECK_QUALITY_MEMORY,
    step_settings=CheckQualityJobSettings,
    undo=None,
    undo_kind="none",
    slot="cpu",
    outcome_rules=OUTCOME_RULES,
    thread_prefix="check-quality",
)
