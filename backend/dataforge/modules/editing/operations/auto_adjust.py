from __future__ import annotations

from pathlib import Path

from dataforge.assets.changes import Changes
from dataforge.assets.edit_state import original_path_for
from dataforge.assets.media_cache import MediaCache
from dataforge.assets.probe.video import probe_source
from dataforge.engine.operation import (
    FolderFile,
    Operation,
    PlanContext,
    PlanOutcome,
    RunContext,
    RunResult,
    RunStats,
    Scope,
    Verdict,
    build_plan,
)
from dataforge.engine.outcome import NO_WARNING_OUTCOME_RULES, finished_cleanly, warning_message
from dataforge.engine.runner import ProgressCallback
from dataforge.engine.wire import OperationPlan
from dataforge.modules.editing.color.adjust import IDENTITY_EPSILON
from dataforge.modules.editing.color.auto import (
    NothingToAnalyseError,
    suggest_image_adjust,
    suggest_video_adjust,
    with_auto,
)
from dataforge.modules.editing.constants import IMAGE_EDIT_EXTENSIONS, VIDEO_EDIT_EXTENSIONS
from dataforge.modules.editing.image import read_image_edit_spec
from dataforge.modules.editing.messages import ffmpeg_job_error_message
from dataforge.modules.editing.operations.spec_batch import (
    edit_job_files,
    run_edit_spec_job,
    save_image_spec,
    save_video_spec,
)
from dataforge.modules.editing.video import read_edit_spec
from dataforge.modules.editing.wire import (
    AutoAdjustRunSettings,
    ColorAdjust,
    ImageEditSpec,
    VideoEditSpec,
)
from dataforge.platform.compute import ComputeExecutor
from dataforge.platform.ffmpeg.binary import ffmpeg_path
from dataforge.platform.ffmpeg.run import ShouldCancel
from dataforge.platform.imaging.io import AnimatedImageError


class AlreadyAdjustedError(Exception):
    """Applying or resetting would leave the file as it is."""


def validate_auto_adjust_folder(folder: Path, selected_paths: list[Path] | None = None) -> None:
    edit_job_files(folder, selected_paths)


def _same_adjust(first: ColorAdjust, second: ColorAdjust) -> bool:
    return all(
        abs(value - getattr(second, tool)) < IDENTITY_EPSILON
        for tool, value in first.model_dump().items()
    )


def _auto_adjusted[SpecT: (ImageEditSpec, VideoEditSpec)](
    spec: SpecT, suggestion: ColorAdjust, *, replace: bool
) -> SpecT:
    if replace:
        adjust, auto = with_auto(ColorAdjust(), None, suggestion)
    else:
        adjust, auto = with_auto(spec.adjust, spec.auto_adjust, suggestion)
    if _same_adjust(adjust, spec.adjust):
        raise AlreadyAdjustedError
    return spec.model_copy(update={"adjust": adjust, "auto_adjust": auto})


def _reset_adjustments[SpecT: (ImageEditSpec, VideoEditSpec)](spec: SpecT) -> SpecT:
    adjust = ColorAdjust()
    if spec.adjust == adjust and spec.auto_adjust is None:
        raise AlreadyAdjustedError
    return spec.model_copy(update={"adjust": adjust, "auto_adjust": None})


def auto_adjust_image(
    media: Path,
    *,
    replace: bool = False,
    reset: bool = False,
    pool: ComputeExecutor | None = None,
    changes: Changes,
) -> None:
    spec = read_image_edit_spec(media) or ImageEditSpec()
    if reset:
        adjusted = _reset_adjustments(spec)
    else:
        pool_kwargs = {"pool": pool} if pool is not None else {}
        suggestion = suggest_image_adjust(
            original_path_for(media), spec.masks, spec.crop, **pool_kwargs
        )
        adjusted = _auto_adjusted(spec, suggestion, replace=replace)
    save_image_spec(media, adjusted, changes=changes)


def auto_adjust_video(
    media: Path,
    *,
    replace: bool = False,
    reset: bool = False,
    ffmpeg: str | None = None,
    should_cancel: ShouldCancel | None = None,
    pool: ComputeExecutor | None = None,
    changes: Changes,
    media_cache: MediaCache | None = None,
) -> None:
    spec = read_edit_spec(media) or VideoEditSpec()
    probe = None
    if reset:
        adjusted = _reset_adjustments(spec)
    else:
        source = original_path_for(media)
        probe = probe_source(source)
        pool_kwargs = {"pool": pool} if pool is not None else {}
        suggestion = suggest_video_adjust(
            source,
            spec.masks,
            spec.crop,
            start=spec.trim_start,
            end=spec.trim_end,
            duration=probe.seconds,
            **pool_kwargs,
        )
        adjusted = _auto_adjusted(spec, suggestion, replace=replace)
    save_video_spec(
        media,
        adjusted,
        ffmpeg=ffmpeg,
        should_cancel=should_cancel,
        probe=probe,
        changes=changes,
        media_cache=media_cache,
    )


def auto_adjust_file(
    media: Path,
    *,
    replace: bool = False,
    reset: bool = False,
    ffmpeg: str | None = None,
    should_cancel: ShouldCancel | None = None,
    pool: ComputeExecutor | None = None,
    changes: Changes,
    media_cache: MediaCache | None = None,
) -> str:
    """Returns ``image`` or ``video``."""
    if media.suffix.lower() in VIDEO_EDIT_EXTENSIONS:
        auto_adjust_video(
            media,
            replace=replace,
            reset=reset,
            ffmpeg=ffmpeg,
            should_cancel=should_cancel,
            pool=pool,
            changes=changes,
            media_cache=media_cache,
        )
        return "video"

    auto_adjust_image(media, replace=replace, reset=reset, pool=pool, changes=changes)
    return "image"


def run_auto_adjust_job(
    folder: Path,
    *,
    on_progress: ProgressCallback | None = None,
    should_cancel: ShouldCancel | None = None,
    ffmpeg: str | None = None,
    selected_paths: list[Path] | None = None,
    replace_adjustments: bool = False,
    reset_adjustments: bool = False,
    pool: ComputeExecutor | None = None,
    changes: Changes,
    media_cache: MediaCache | None = None,
) -> dict[str, object]:
    media_files = edit_job_files(folder, selected_paths)
    resolved_ffmpeg = ffmpeg or ffmpeg_path()
    return run_edit_spec_job(
        folder,
        media_files,
        lambda media: auto_adjust_file(
            media,
            replace=replace_adjustments,
            reset=reset_adjustments,
            ffmpeg=resolved_ffmpeg,
            should_cancel=should_cancel,
            pool=pool,
            changes=changes,
            media_cache=media_cache,
        ),
        unchanged=AlreadyAdjustedError,
        skipped=(NothingToAnalyseError, AnimatedImageError),
        by_kind=True,
        on_progress=on_progress,
        should_cancel=should_cancel,
        claims=changes.claims,
    )


def auto_adjust_error_message(stats: dict[str, int]) -> str | None:
    return ffmpeg_job_error_message(
        stats,
        "auto-adjust",
        kept_one=" It was left unchanged.",
        kept_many=" They were left unchanged.",
    )


OUTCOME_RULES = NO_WARNING_OUTCOME_RULES

_EDITABLE_EXTENSIONS = frozenset(IMAGE_EDIT_EXTENSIONS | VIDEO_EDIT_EXTENSIONS)

_AUTO_ADJUST_OUTCOMES: tuple[PlanOutcome, ...] = (
    PlanOutcome(key="write", tone="run", label="Adjust", active=True),
    PlanOutcome(key="keep", tone="dim", label="Nothing to reset", rare=True),
    PlanOutcome(key="unsupported", tone="dim", label="Skip, format not supported", rare=True),
)

_RESET_ADJUST_OUTCOMES: tuple[PlanOutcome, ...] = (
    PlanOutcome(key="write", tone="run", label="Reset", active=True),
    PlanOutcome(key="keep", tone="dim", label="Nothing to reset", rare=True),
    PlanOutcome(key="unsupported", tone="dim", label="Skip, format not supported", rare=True),
)


def plan_auto_adjust(
    ctx: PlanContext, scope: Scope, settings: AutoAdjustRunSettings
) -> OperationPlan:
    """Classify editable files for Auto-adjust or color reset without decoding frames."""
    items = ctx.folder_view.files(scope)
    outcomes = _RESET_ADJUST_OUTCOMES if settings.reset_adjustments else _AUTO_ADJUST_OUTCOMES
    reset = settings.reset_adjustments

    def classify(item: FolderFile) -> str:
        name = item.name
        dot = name.rfind(".")
        if dot <= 0 or name[dot:].lower() not in _EDITABLE_EXTENSIONS:
            return "unsupported"
        if reset and not item.has_backup:
            return "keep"
        return "write"

    return build_plan(items, outcomes, classify)


def _prepare_auto_adjust(
    _ctx: RunContext, scope: Scope, _settings: AutoAdjustRunSettings
) -> str | None:
    validate_auto_adjust_folder(scope.folder, scope.files)
    return ffmpeg_path()


def _run_auto_adjust(
    ctx: RunContext,
    scope: Scope,
    settings: AutoAdjustRunSettings,
    prepared: object,
) -> RunResult:
    resolved_ffmpeg = prepared if isinstance(prepared, str) else ffmpeg_path()
    raw = run_auto_adjust_job(
        scope.folder,
        on_progress=ctx.on_progress,
        should_cancel=ctx.should_cancel,
        ffmpeg=resolved_ffmpeg,
        selected_paths=scope.files,
        replace_adjustments=settings.replace_adjustments,
        reset_adjustments=settings.reset_adjustments,
        pool=ctx.compute,
        changes=ctx.changes,
        media_cache=ctx.media_cache,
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


def verdict_auto_adjust(stats: RunStats, _generates: bool) -> Verdict:
    error = auto_adjust_error_message(stats)
    if error is not None:
        return Verdict(status="failed", error=error, lets_next_start=False)
    rule_map = {"auto_adjust": OUTCOME_RULES}
    clean = finished_cleanly("auto_adjust", "completed", stats, rules=rule_map)
    warning = warning_message("auto_adjust", "completed", stats, rules=rule_map)
    return Verdict(status="completed", warning=warning, lets_next_start=clean)


AUTO_ADJUST_OPERATION: Operation[AutoAdjustRunSettings] = Operation(
    id="auto_adjust",
    label="Auto-adjust",
    settings=AutoAdjustRunSettings,
    plan=plan_auto_adjust,
    prepare=_prepare_auto_adjust,
    run=_run_auto_adjust,
    verdict=verdict_auto_adjust,
    memory=None,
    step_settings=AutoAdjustRunSettings,
    undo=None,
    undo_kind="originals",
    slot="cpu",
    outcome_rules=OUTCOME_RULES,
    thread_prefix="auto-adjust",
)
