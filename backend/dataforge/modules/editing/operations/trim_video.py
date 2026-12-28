"""Shorten videos to a played length via the edit sidecar; never past an existing trim."""

from __future__ import annotations

import math
from pathlib import Path

from dataforge.assets.changes import Changes
from dataforge.assets.edit_state import original_path_for, sweep_edit_temp_files
from dataforge.assets.probe.video import SourceProbe, probe_source
from dataforge.engine.operation import (
    FolderFile,
    Operation,
    PlanContext,
    PlanOutcome,
    RunContext,
    RunStats,
    Scope,
    SettingsMemory,
    Verdict,
    build_plan,
    per_file,
)
from dataforge.engine.outcome import NO_WARNING_OUTCOME_RULES, finished_cleanly
from dataforge.engine.runner import FileOutcome, ProgressCallback
from dataforge.engine.wire import OperationPlan
from dataforge.modules.editing.constants import (
    MAX_TRIM_LENGTH_SECONDS,
    MIN_TRIM_LENGTH_SECONDS,
    VIDEO_EDIT_EXTENSIONS,
)
from dataforge.modules.editing.messages import ffmpeg_job_error_message
from dataforge.modules.editing.operation_settings import SETTINGS_STORES
from dataforge.modules.editing.operations.spec_batch import (
    edit_job_files,
    run_edit_spec_job,
    save_video_spec,
)
from dataforge.modules.editing.video import IDENTITY_EPSILON, read_edit_spec
from dataforge.modules.editing.wire import (
    TrimVideoJobSettings,
    TrimVideoKeep,
    TrimVideoRunSettings,
    VideoEditSpec,
)
from dataforge.platform.ffmpeg.binary import ffmpeg_path
from dataforge.platform.ffmpeg.run import FfmpegCancelled, ShouldCancel
from dataforge.platform.imaging.io import ImageReadError

#: Float noise must not drop a whole frame.
_FRAME_EPSILON = 1e-6

_TRIM_OUTCOMES: tuple[PlanOutcome, ...] = (
    PlanOutcome(key="write", tone="run", label="Shorten", active=True),
    PlanOutcome(key="keep", tone="dim", label="Short enough"),
    PlanOutcome(key="skip", tone="dim", label="Not a video"),
)

_RESET_TRIM_OUTCOMES: tuple[PlanOutcome, ...] = (
    PlanOutcome(key="write", tone="run", label="Clear trim", active=True),
    PlanOutcome(key="keep", tone="dim", label="Not trimmed"),
    PlanOutcome(key="skip", tone="dim", label="Not a video"),
)


class AlreadyTrimmedError(Exception):
    """Already within the length, or no trim to clear."""


def _trim_video_files(folder: Path, selected_paths: list[Path] | None) -> list[Path]:
    return edit_job_files(
        folder,
        selected_paths,
        extensions=VIDEO_EDIT_EXTENSIONS,
        missing="No MP4, MOV or M4V files found in folder",
    )


def validate_trim_video_folder(folder: Path, selected_paths: list[Path] | None = None) -> None:
    _trim_video_files(folder, selected_paths)


def trimmed_spec(
    spec: VideoEditSpec, probe: SourceProbe, max_seconds: float, keep: TrimVideoKeep
) -> VideoEditSpec:
    """Trim values are frame boundaries; the half-frame margin belongs to the command."""
    fps = probe.frame_rate
    if fps is None:
        raise ValueError("The video's frame rate could not be read")

    first = round(spec.trim_start * fps)
    if spec.trim_end is not None:
        end = round(spec.trim_end * fps)
    elif probe.seconds is not None:
        end = round(probe.seconds * fps)
    else:
        raise ValueError("The video's length could not be read")

    # The source span over the speed.
    frames = max(1, math.floor(max_seconds * spec.speed * fps + _FRAME_EPSILON))
    if end - first <= frames:
        raise AlreadyTrimmedError

    if keep == "start":
        start = first
    elif keep == "middle":
        start = first + (end - first - frames) // 2
    else:
        start = end - frames

    # A kept edge stays exactly as stored.
    trim_start = spec.trim_start if start == first else start / fps
    trim_end = spec.trim_end if spec.trim_end is not None and start + frames == end else None
    # A take below the minimum trim is the file's read error, not a bad sidecar.
    return VideoEditSpec.model_validate(
        {
            **spec.model_dump(),
            "trim_start": trim_start,
            "trim_end": trim_end if trim_end is not None else (start + frames) / fps,
        }
    )


def _cleared_trim(spec: VideoEditSpec) -> VideoEditSpec:
    if spec.trim_start < IDENTITY_EPSILON and spec.trim_end is None:
        raise AlreadyTrimmedError
    return spec.model_copy(update={"trim_start": 0.0, "trim_end": None})


def trim_video(
    media: Path,
    max_seconds: float,
    keep: TrimVideoKeep,
    *,
    reset: bool = False,
    ffmpeg: str | None = None,
    should_cancel: ShouldCancel | None = None,
    changes: Changes,
) -> None:
    spec = read_edit_spec(media) or VideoEditSpec()
    probe = None
    if reset:
        trimmed = _cleared_trim(spec)
    else:
        probe = probe_source(original_path_for(media))
        trimmed = trimmed_spec(spec, probe, max_seconds, keep)
    save_video_spec(
        media,
        trimmed,
        ffmpeg=ffmpeg,
        should_cancel=should_cancel,
        probe=probe,
        changes=changes,
    )


def run_trim_video_job(
    folder: Path,
    *,
    on_progress: ProgressCallback | None = None,
    should_cancel: ShouldCancel | None = None,
    ffmpeg: str | None = None,
    selected_paths: list[Path] | None = None,
    max_seconds: float,
    keep: TrimVideoKeep = "start",
    reset_trim: bool = False,
    changes: Changes,
) -> dict[str, object]:
    media_files = _trim_video_files(folder, selected_paths)
    resolved_ffmpeg = ffmpeg or ffmpeg_path()
    return run_edit_spec_job(
        folder,
        media_files,
        lambda media: trim_video(
            media,
            max_seconds,
            keep,
            reset=reset_trim,
            ffmpeg=resolved_ffmpeg,
            should_cancel=should_cancel,
            changes=changes,
        ),
        unchanged=AlreadyTrimmedError,
        on_progress=on_progress,
        should_cancel=should_cancel,
        claims=changes.claims,
    )


def trim_video_error_message(stats: dict[str, int]) -> str | None:
    return ffmpeg_job_error_message(
        stats,
        "trim",
        kept_one=" It was left unchanged.",
        kept_many=" They were left unchanged.",
    )


OUTCOME_RULES = NO_WARNING_OUTCOME_RULES


def _trim_video_problem(settings: TrimVideoRunSettings) -> str | None:
    if settings.reset_trim:
        return None
    if (
        not math.isfinite(settings.max_seconds)
        or settings.max_seconds < MIN_TRIM_LENGTH_SECONDS
        or settings.max_seconds > MAX_TRIM_LENGTH_SECONDS
    ):
        return (
            f"Longest length must be {MIN_TRIM_LENGTH_SECONDS:g} to {MAX_TRIM_LENGTH_SECONDS:g} s."
        )
    return None


def plan_trim_video(
    ctx: PlanContext, scope: Scope, settings: TrimVideoRunSettings
) -> OperationPlan:
    """Classify scoped files without writing or calling external services."""
    problem = _trim_video_problem(settings)
    items = ctx.folder_view.files(scope)
    outcomes = _RESET_TRIM_OUTCOMES if settings.reset_trim else _TRIM_OUTCOMES

    def classify(item: FolderFile) -> str:
        if item.path.suffix.lower() not in VIDEO_EDIT_EXTENSIONS:
            return "skip"
        if settings.reset_trim:
            return "write" if item.has_backup else "keep"
        duration = ctx.folder_view.duration_of(item)
        return "write" if (duration or 0.0) > settings.max_seconds else "keep"

    return build_plan(items, outcomes, classify, problem=problem)


def prepare_trim_video(
    _ctx: RunContext, scope: Scope, _settings: TrimVideoRunSettings
) -> str | None:
    validate_trim_video_folder(scope.folder, scope.files)
    return ffmpeg_path()


def _select_trim_files(
    _ctx: RunContext, scope: Scope, _settings: TrimVideoRunSettings
) -> list[Path]:
    return _trim_video_files(scope.folder, scope.files)


def _apply_trim_file(
    ctx: RunContext,
    media: Path,
    settings: TrimVideoRunSettings,
    prepared: object,
) -> FileOutcome:
    resolved_ffmpeg = prepared if isinstance(prepared, str) else ffmpeg_path()
    assert ctx.changes is not None
    try:
        trim_video(
            media,
            settings.max_seconds,
            settings.keep,
            reset=settings.reset_trim,
            ffmpeg=resolved_ffmpeg,
            should_cancel=ctx.should_cancel,
            changes=ctx.changes,
        )
    except AlreadyTrimmedError:
        return FileOutcome.counted("unchanged")
    except FfmpegCancelled:
        return FileOutcome.cancelled()
    except (ImageReadError, ValueError) as exc:
        return FileOutcome.counted("read_error", exc)
    except RuntimeError as exc:
        return FileOutcome.counted("ffmpeg_error", exc)
    except OSError as exc:
        return FileOutcome.counted("write_error", exc)
    return FileOutcome(status="success", stats={"success": 1})


def _trim_initial_stats(total: int) -> dict[str, int]:
    return {
        "total": total,
        "success": 0,
        "unchanged": 0,
        "busy": 0,
        "read_error": 0,
        "write_error": 0,
        "ffmpeg_error": 0,
        "cancelled": 0,
    }


def verdict_trim_video(stats: RunStats, _generates: bool) -> Verdict:
    error = trim_video_error_message(stats)
    if error is not None:
        return Verdict(status="failed", error=error, lets_next_start=False)
    clean = finished_cleanly("trim_video", "completed", stats, rules={"trim_video": OUTCOME_RULES})
    return Verdict(status="completed", lets_next_start=clean)


def _save_trim_memory(db, folder_key: str, settings: TrimVideoRunSettings) -> None:
    SETTINGS_STORES["trim_video"].save(
        db,
        folder_key,
        TrimVideoJobSettings(max_seconds=settings.max_seconds, keep=settings.keep),
    )


TRIM_VIDEO_MEMORY: SettingsMemory[TrimVideoRunSettings] = SettingsMemory(
    response=TrimVideoJobSettings,
    load=lambda db, folder_key: SETTINGS_STORES["trim_video"].get(db, folder_key),
    save=_save_trim_memory,
    folder_keys=lambda db: SETTINGS_STORES["trim_video"].folder_keys(db),
    forget_folders=lambda db: SETTINGS_STORES["trim_video"].forget_folders(db),
)


TRIM_VIDEO_OPERATION: Operation[TrimVideoRunSettings] = Operation(
    id="trim_video",
    label="Trim to length",
    settings=TrimVideoRunSettings,
    plan=plan_trim_video,
    prepare=prepare_trim_video,
    run=per_file(
        _select_trim_files,
        _apply_trim_file,
        activity="render",
        before=lambda ctx, scope, _s: (
            sweep_edit_temp_files(scope.folder, claims=ctx.claims)
            if ctx.claims is not None
            else None
        ),
        initial_stats=_trim_initial_stats,
    ),
    verdict=verdict_trim_video,
    memory=TRIM_VIDEO_MEMORY,
    step_settings=TrimVideoRunSettings,
    undo_kind="originals",
    slot="cpu",
    outcome_rules=OUTCOME_RULES,
    thread_prefix="trim-video",
)
