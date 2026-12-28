"""Fit to a megapixel budget or reset; the rule lives in the edit sidecar."""

from __future__ import annotations

import math
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from dataforge.assets.changes import Changes
from dataforge.assets.edit_state import has_backup, original_path_for
from dataforge.assets.probe.dimensions import media_dimensions
from dataforge.assets.probe.video import probe_source
from dataforge.assets.stat_cache import cached_by_stat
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
from dataforge.engine.outcome import NO_WARNING_OUTCOME_RULES, finished_cleanly, warning_message
from dataforge.engine.runner import ProgressCallback
from dataforge.engine.wire import OperationPlan, VideoFrameRate
from dataforge.modules.editing.constants import IMAGE_EDIT_EXTENSIONS, VIDEO_EDIT_EXTENSIONS
from dataforge.modules.editing.image import IDENTITY_EPSILON, fit_input_size, read_image_edit_spec
from dataforge.modules.editing.messages import ffmpeg_job_error_message
from dataforge.modules.editing.operation_settings import SETTINGS_STORES
from dataforge.modules.editing.operations.spec_batch import (
    edit_job_files,
    run_edit_spec_job,
    save_image_spec,
    save_video_spec,
)
from dataforge.modules.editing.video import cropped_frame_size, read_edit_spec
from dataforge.modules.editing.wire import (
    ImageEditSpec,
    ResizeJobSettings,
    ResizePreviewResponse,
    ResizeRunSettings,
    ResizeSource,
    VideoEditSpec,
)
from dataforge.platform.constants import MAX_RESIZE_MEGAPIXELS, MAX_RESIZE_MULTIPLE
from dataforge.platform.ffmpeg.binary import ffmpeg_path
from dataforge.platform.ffmpeg.run import ShouldCancel
from dataforge.platform.imaging.io import AnimatedImageError, load_image_for_edit
from dataforge.platform.imaging.size_fit import fit_scale, fitted_size
from dataforge.platform.wire import ResizeMode, SizeFit


class AlreadyResizedError(Exception):
    """The rule is already stored, would not change the size, or would undo an earlier resize."""


class TooSmallToResizeError(Exception):
    """A side is shorter than one grid cell."""


def validate_resize_folder(folder: Path, selected_paths: list[Path] | None = None) -> None:
    edit_job_files(folder, selected_paths)


def _is_video(media: Path) -> bool:
    return media.suffix.lower() in VIDEO_EDIT_EXTENSIONS


def _original_size(media: Path) -> tuple[int, int] | None:
    """As the job reads it, without decoding a picture."""
    original = original_path_for(media)
    try:
        stat = original.stat()
    except OSError:
        return None
    if not _is_video(media):
        return media_dimensions(original, "image", stat.st_mtime_ns, stat.st_size)
    return cached_by_stat(
        "resize-source",
        original,
        stat.st_mtime_ns,
        stat.st_size,
        lambda: probe_source(original).size,
        lambda: None,
    )


def _resize_source(media: Path) -> ResizeSource:
    size = _original_size(media)
    spec: ImageEditSpec | VideoEditSpec
    if _is_video(media):
        spec = read_edit_spec(media) or VideoEditSpec()
        frame = cropped_frame_size(size, spec) if size else None
        frame_rate = spec.frame_rate
    else:
        spec = read_image_edit_spec(media) or ImageEditSpec()
        frame = fit_input_size(size, spec) if size else None
        frame_rate = None
    width, height = frame or (None, None)
    return ResizeSource(
        width=width, height=height, fit=spec.fit, scale=spec.scale, frame_rate=frame_rate
    )


def preview_resize(
    folder: Path, selected_paths: list[Path] | None = None
) -> dict[str, ResizeSource]:
    """What each edited file is resized from; the rest are resized as they are listed."""
    media_files = edit_job_files(folder, selected_paths)
    with ThreadPoolExecutor(max_workers=min(16, len(media_files))) as pool:
        backed_up = pool.map(has_backup, media_files)
        edited = [media for media, kept in zip(media_files, backed_up, strict=True) if kept]
        sources = pool.map(_resize_source, edited)
        return {str(media): source for media, source in zip(edited, sources, strict=True)}


def _scaled_by(spec: ImageEditSpec | VideoEditSpec, frame: tuple[int, int]) -> bool:
    if abs(spec.scale - 1.0) > IDENTITY_EPSILON:
        return True
    return spec.fit is not None and fit_scale(frame, spec.fit) != 1.0


def _with_fit[SpecT: (ImageEditSpec, VideoEditSpec)](
    spec: SpecT, fit: SizeFit, frame: tuple[int, int] | None, *, even: bool
) -> SpecT:
    """``None`` when it could not be read."""
    if spec.fit == fit:
        raise AlreadyResizedError

    if frame is not None:
        # A second pass the other way must not put what the first pass scaled back to full size.
        if fit_scale(frame, fit) == 1.0 and _scaled_by(spec, frame):
            raise AlreadyResizedError

        target = fitted_size(frame, fit, even=even)
        if target is None:
            raise TooSmallToResizeError(
                f"{frame[0]} x {frame[1]} px is smaller than one {fit.multiple} px cell"
            )
        # A no-op rule would re-encode for nothing.
        if target == frame and spec.fit is None and spec.scale == 1.0:
            raise AlreadyResizedError

    return spec.model_copy(update={"fit": fit, "scale": 1.0})


def _reset_size[SpecT: (ImageEditSpec, VideoEditSpec)](spec: SpecT) -> SpecT:
    if spec.fit is None and spec.scale == 1.0:
        raise AlreadyResizedError
    return spec.model_copy(update={"fit": None, "scale": 1.0})


def resize_image(media: Path, fit: SizeFit, *, reset: bool = False, changes: Changes) -> None:
    spec = read_image_edit_spec(media) or ImageEditSpec()
    if reset:
        resized = _reset_size(spec)
    else:
        # EXIF orientation decides which side is the width.
        image, _ = load_image_for_edit(original_path_for(media))
        resized = _with_fit(spec, fit, fit_input_size(image.size, spec), even=False)
    save_image_spec(media, resized, changes=changes)


def resize_video(
    media: Path,
    fit: SizeFit,
    *,
    reset: bool = False,
    frame_rate: VideoFrameRate | None = None,
    ffmpeg: str | None = None,
    should_cancel: ShouldCancel | None = None,
    changes: Changes,
) -> None:
    """``None`` leaves the stored rate alone."""
    spec = read_edit_spec(media) or VideoEditSpec()
    probe = None
    if reset:
        resized = _reset_size(spec)
    else:
        retimed = frame_rate is not None and spec.frame_rate != frame_rate
        probe = probe_source(original_path_for(media))
        frame = cropped_frame_size(probe.size, spec) if probe.size else None
        try:
            resized = _with_fit(spec, fit, frame, even=True)
        except AlreadyResizedError:
            if not retimed:
                raise
            resized = spec
        if retimed:
            resized = resized.model_copy(update={"frame_rate": frame_rate})
    save_video_spec(
        media,
        resized,
        ffmpeg=ffmpeg,
        should_cancel=should_cancel,
        probe=probe,
        changes=changes,
    )


def resize_file(
    media: Path,
    fit: SizeFit,
    *,
    reset: bool = False,
    frame_rate: VideoFrameRate | None = None,
    ffmpeg: str | None = None,
    should_cancel: ShouldCancel | None = None,
    changes: Changes,
) -> str:
    """Returns ``image`` or ``video``; images ignore ``frame_rate``."""
    if _is_video(media):
        resize_video(
            media,
            fit,
            reset=reset,
            frame_rate=frame_rate,
            ffmpeg=ffmpeg,
            should_cancel=should_cancel,
            changes=changes,
        )
        return "video"

    resize_image(media, fit, reset=reset, changes=changes)
    return "image"


def run_resize_job(
    folder: Path,
    *,
    on_progress: ProgressCallback | None = None,
    should_cancel: ShouldCancel | None = None,
    ffmpeg: str | None = None,
    selected_paths: list[Path] | None = None,
    megapixels: float,
    multiple: int,
    mode: ResizeMode = "larger",
    reset_size: bool = False,
    frame_rate: VideoFrameRate | None = None,
    changes: Changes,
) -> dict[str, object]:
    fit = SizeFit(megapixels=megapixels, multiple=multiple, mode=mode)
    media_files = edit_job_files(folder, selected_paths)
    resolved_ffmpeg = ffmpeg or ffmpeg_path()
    return run_edit_spec_job(
        folder,
        media_files,
        lambda media: resize_file(
            media,
            fit,
            reset=reset_size,
            frame_rate=frame_rate,
            ffmpeg=resolved_ffmpeg,
            should_cancel=should_cancel,
            changes=changes,
        ),
        unchanged=AlreadyResizedError,
        skipped=(TooSmallToResizeError, AnimatedImageError),
        by_kind=True,
        on_progress=on_progress,
        should_cancel=should_cancel,
        claims=changes.claims,
    )


def resize_error_message(stats: dict[str, int]) -> str | None:
    return ffmpeg_job_error_message(
        stats,
        "resize",
        kept_one=" It was left unchanged.",
        kept_many=" They were left unchanged.",
    )


OUTCOME_RULES = NO_WARNING_OUTCOME_RULES

_IMAGE_EDIT_EXT_SET = frozenset(IMAGE_EDIT_EXTENSIONS)
_VIDEO_EDIT_EXT_SET = frozenset(VIDEO_EDIT_EXTENSIONS)

_RESIZE_OUTCOMES: tuple[PlanOutcome, ...] = (
    PlanOutcome(key="shrink", tone="run", label="Shrink", active=True),
    PlanOutcome(key="grow", tone="attn", label="Enlarge", active=True),
    PlanOutcome(key="grid", tone="dim", label="Only trim to the grid", active=True),
    PlanOutcome(key="fits", tone="dim", label="Already fits"),
    PlanOutcome(key="unsupported", tone="dim", label="Skip, format not supported", rare=True),
)

_RESET_SIZE_OUTCOMES: tuple[PlanOutcome, ...] = (
    PlanOutcome(key="shrink", tone="run", label="Reset to original", active=True),
    PlanOutcome(key="keep", tone="dim", label="Not resized"),
    PlanOutcome(key="unsupported", tone="dim", label="Skip, format not supported", rare=True),
)


def _resize_problem(settings: ResizeRunSettings) -> str | None:
    if settings.reset_size:
        return None
    if (
        not math.isfinite(settings.megapixels)
        or settings.megapixels <= 0
        or settings.megapixels > MAX_RESIZE_MEGAPIXELS
    ):
        return f"Megapixels must be above 0 and at most {MAX_RESIZE_MEGAPIXELS:g}."
    if (
        isinstance(settings.multiple, bool)
        or not isinstance(settings.multiple, int)
        or settings.multiple < 1
        or settings.multiple > MAX_RESIZE_MULTIPLE
    ):
        return f"The pixel multiple must be a whole number from 1 to {MAX_RESIZE_MULTIPLE}."
    return None


def _plan_resize_outcome(
    frame: tuple[int, int],
    fit: SizeFit,
    source: ResizeSource | None,
    *,
    even: bool,
) -> str:
    """Mirror ``_with_fit`` for planning: returns shrink, grow, grid, keep, or small."""
    stored = source.fit if source is not None else None
    if stored is not None and stored == fit:
        return "keep"

    scale = fit_scale(frame, fit)
    scaled = source is not None and source.scale != 1.0
    if scale == 1.0 and (scaled or (stored is not None and fit_scale(frame, stored) != 1.0)):
        return "keep"

    target = fitted_size(frame, fit, even=even)
    if target is None:
        return "small"
    if target == frame and stored is None and not scaled:
        return "keep"
    if scale == 1.0:
        return "grid"
    return "grow" if scale > 1.0 else "shrink"


def _known_resize_source(item: FolderFile) -> ResizeSource | None:
    """Read an edited file's original size and sizing rule; ``None`` if unreadable."""
    if not item.has_backup or not has_backup(item.path):
        return None
    source = _resize_source(item.path)
    if (
        source.width is None
        and source.fit is None
        and source.scale == 1.0
        and source.frame_rate is None
    ):
        return None
    return source


def plan_resize(ctx: PlanContext, scope: Scope, settings: ResizeRunSettings) -> OperationPlan:
    """Classify scoped files for megapixel fitting or reset using cached dimensions and specs."""
    problem = _resize_problem(settings)
    items = ctx.folder_view.files(scope)
    valid_fit = (
        math.isfinite(settings.megapixels)
        and settings.megapixels > 0
        and isinstance(settings.multiple, int)
        and not isinstance(settings.multiple, bool)
        and settings.multiple >= 1
    )
    fit = (
        SizeFit.model_construct(
            megapixels=settings.megapixels, multiple=settings.multiple, mode=settings.mode
        )
        if valid_fit
        else None
    )
    dimensions_of = ctx.folder_view.dimensions_of
    unknown_count = 0

    def classify(item: FolderFile) -> str:
        nonlocal unknown_count
        name = item.name
        dot = name.rfind(".")
        ext = name[dot:].lower() if dot > 0 else ""
        is_video = ext in _VIDEO_EDIT_EXT_SET
        if not is_video and ext not in _IMAGE_EDIT_EXT_SET:
            return "unsupported"

        source = _known_resize_source(item)
        unknown = item.has_backup and source is None
        if settings.reset_size:
            resized = source is not None and (source.scale != 1.0 or source.fit is not None)
            return "shrink" if (resized or unknown) else "keep"

        if fit is None:
            return "unsupported"
        if source is not None and source.width and source.height:
            frame: tuple[int, int] | None = (source.width, source.height)
        else:
            frame = dimensions_of(item)
        if frame is None or not frame[0] or not frame[1]:
            return "unsupported"

        if unknown:
            unknown_count += 1
        outcome = _plan_resize_outcome(frame, fit, source, even=is_video)
        if outcome == "small":
            return "fits"
        if outcome != "keep":
            return outcome
        retimed = (
            is_video
            and settings.frame_rate is not None
            and (settings.frame_rate != (source.frame_rate if source is not None else None))
        )
        return "grid" if retimed else "fits"

    outcomes = _RESET_SIZE_OUTCOMES if settings.reset_size else _RESIZE_OUTCOMES
    plan = build_plan(items, outcomes, classify, problem=problem)
    if unknown_count > 0:
        plan = plan.model_copy(update={"note": "Edited files may differ."})
    return plan


def sample_resize(
    _ctx: RunContext, scope: Scope, _settings: ResizeRunSettings
) -> ResizePreviewResponse:
    return ResizePreviewResponse(sources=preview_resize(scope.folder, scope.files))


def _prepare_resize(_ctx: RunContext, scope: Scope, _settings: ResizeRunSettings) -> str | None:
    validate_resize_folder(scope.folder, scope.files)
    return ffmpeg_path()


def _run_resize(
    ctx: RunContext,
    scope: Scope,
    settings: ResizeRunSettings,
    prepared: object,
) -> RunResult:
    resolved_ffmpeg = prepared if isinstance(prepared, str) else ffmpeg_path()
    assert ctx.changes is not None
    raw = run_resize_job(
        scope.folder,
        on_progress=ctx.on_progress,
        should_cancel=ctx.should_cancel,
        ffmpeg=resolved_ffmpeg,
        selected_paths=scope.files,
        megapixels=settings.megapixels,
        multiple=settings.multiple,
        mode=settings.mode,
        reset_size=settings.reset_size,
        frame_rate=settings.frame_rate,
        changes=ctx.changes,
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


def verdict_resize(stats: RunStats, _generates: bool) -> Verdict:
    error = resize_error_message(stats)
    if error is not None:
        return Verdict(status="failed", error=error, lets_next_start=False)
    rule_map = {"resize": OUTCOME_RULES}
    clean = finished_cleanly("resize", "completed", stats, rules=rule_map)
    warning = warning_message("resize", "completed", stats, rules=rule_map)
    return Verdict(status="completed", warning=warning, lets_next_start=clean)


def _save_resize_memory(db, folder_key: str, settings: ResizeRunSettings) -> None:
    SETTINGS_STORES["resize"].save(
        db,
        folder_key,
        ResizeJobSettings(
            megapixels=settings.megapixels,
            multiple=settings.multiple,
            mode=settings.mode,
            frame_rate=settings.frame_rate,
        ),
    )


RESIZE_MEMORY: SettingsMemory[ResizeRunSettings] = SettingsMemory(
    response=ResizeJobSettings,
    load=lambda db, folder_key: SETTINGS_STORES["resize"].get(db, folder_key),
    save=_save_resize_memory,
    folder_keys=lambda db: SETTINGS_STORES["resize"].folder_keys(db),
    forget_folders=lambda db: SETTINGS_STORES["resize"].forget_folders(db),
)


RESIZE_OPERATION: Operation[ResizeRunSettings] = Operation(
    id="resize",
    label="Resize",
    settings=ResizeRunSettings,
    plan=plan_resize,
    prepare=_prepare_resize,
    run=_run_resize,
    verdict=verdict_resize,
    sample=sample_resize,
    sample_response=ResizePreviewResponse,
    sample_mode="preview",
    memory=RESIZE_MEMORY,
    step_settings=ResizeRunSettings,
    undo=None,
    undo_kind="originals",
    slot="cpu",
    outcome_rules=OUTCOME_RULES,
    thread_prefix="resize",
)
