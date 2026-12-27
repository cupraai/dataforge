"""Fit to a megapixel budget or reset; the rule lives in the edit sidecar."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from dataforge.assets.edit_state import has_backup, original_path_for
from dataforge.assets.probe.dimensions import media_dimensions
from dataforge.assets.probe.video import probe_source
from dataforge.assets.stat_cache import cached_by_stat
from dataforge.engine.outcome import NO_WARNING_OUTCOME_RULES
from dataforge.engine.runner import ProgressCallback
from dataforge.engine.wire import VideoFrameRate
from dataforge.modules.editing.constants import VIDEO_EDIT_EXTENSIONS
from dataforge.modules.editing.image import IDENTITY_EPSILON, fit_input_size, read_image_edit_spec
from dataforge.modules.editing.messages import ffmpeg_job_error_message
from dataforge.modules.editing.operations.spec_batch import (
    edit_job_files,
    run_edit_spec_job,
    save_image_spec,
    save_video_spec,
)
from dataforge.modules.editing.video import cropped_frame_size, read_edit_spec
from dataforge.modules.editing.wire import ImageEditSpec, ResizeSource, VideoEditSpec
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


def resize_image(media: Path, fit: SizeFit, *, reset: bool = False) -> None:
    spec = read_image_edit_spec(media) or ImageEditSpec()
    if reset:
        resized = _reset_size(spec)
    else:
        # EXIF orientation decides which side is the width.
        image, _ = load_image_for_edit(original_path_for(media))
        resized = _with_fit(spec, fit, fit_input_size(image.size, spec), even=False)
    save_image_spec(media, resized)


def resize_video(
    media: Path,
    fit: SizeFit,
    *,
    reset: bool = False,
    frame_rate: VideoFrameRate | None = None,
    ffmpeg: str | None = None,
    should_cancel: ShouldCancel | None = None,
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
    save_video_spec(media, resized, ffmpeg=ffmpeg, should_cancel=should_cancel, probe=probe)


def resize_file(
    media: Path,
    fit: SizeFit,
    *,
    reset: bool = False,
    frame_rate: VideoFrameRate | None = None,
    ffmpeg: str | None = None,
    should_cancel: ShouldCancel | None = None,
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
        )
        return "video"

    resize_image(media, fit, reset=reset)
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
        ),
        unchanged=AlreadyResizedError,
        skipped=(TooSmallToResizeError, AnimatedImageError),
        by_kind=True,
        on_progress=on_progress,
        should_cancel=should_cancel,
    )


def resize_error_message(stats: dict[str, int]) -> str | None:
    return ffmpeg_job_error_message(
        stats,
        "resize",
        kept_one=" It was left unchanged.",
        kept_many=" They were left unchanged.",
    )


OUTCOME_RULES = NO_WARNING_OUTCOME_RULES
