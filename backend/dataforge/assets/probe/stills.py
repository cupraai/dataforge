from __future__ import annotations

import itertools
import logging
import math
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from PIL import Image

from dataforge.assets.constants import VIDEO_EXTENSIONS, VIDEO_KEYFRAME_COUNT
from dataforge.assets.probe.animation_frames import keyframe_indices
from dataforge.platform.imaging.io import displayed_image
from dataforge.platform.settings import EffectiveSettings, resolve_env_settings

logger = logging.getLogger(__name__)


# Uncapped audio is rejected by the server.
AUDIO_MAX_SECONDS = 15


# Above this, fps is usually a 90000 MPEG timescale.
MAX_PLAUSIBLE_FPS = 1000.0


# Walk back this far when CAP_PROP_FRAME_COUNT overshoots.
TAIL_SEEK_LIMIT = 32


QWEN_MIN_SIDE_PX = 512


# Only a clip's opening is captioned, so frames and audio describe the same moments.
VIDEO_MAX_SECONDS = float(AUDIO_MAX_SECONDS)


VIDEO_FRAME_SCALE_START_SECONDS = 7.0


VIDEO_FRAME_SCALE_END_SECONDS = VIDEO_MAX_SECONDS


def get_keyframes_per_second(settings: EffectiveSettings | None = None) -> int:
    return (settings if settings is not None else resolve_env_settings()).video_keyframes_per_second


def get_max_video_keyframes(settings: EffectiveSettings | None = None) -> int:
    return (settings if settings is not None else resolve_env_settings()).video_max_keyframes


def get_video_frame_max_pixels(settings: EffectiveSettings | None = None) -> int:
    return (settings if settings is not None else resolve_env_settings()).video_frame_max_pixels


def get_video_frame_min_pixels(settings: EffectiveSettings | None = None) -> int:
    return (settings if settings is not None else resolve_env_settings()).video_frame_min_pixels


def get_qwen_min_side_px(settings: EffectiveSettings | None = None) -> int:
    """Never raised above ``QWEN_MIN_SIDE_PX``."""
    aligned = max(32, (math.isqrt(get_video_frame_min_pixels(settings)) // 32) * 32)
    return min(QWEN_MIN_SIDE_PX, aligned)


MediaKind = Literal["image", "video"]


def video_frame_max_pixels_for_seconds(
    seconds: float | None, *, settings: EffectiveSettings | None = None
) -> int:
    """From 7s it lerps down to the 512px-side floor at the 15s span cap."""
    configured = get_video_frame_max_pixels(settings)
    floor = min(configured, get_video_frame_min_pixels(settings))
    if seconds is None or not math.isfinite(seconds) or seconds <= VIDEO_FRAME_SCALE_START_SECONDS:
        return configured
    if seconds >= VIDEO_FRAME_SCALE_END_SECONDS:
        return floor
    span = VIDEO_FRAME_SCALE_END_SECONDS - VIDEO_FRAME_SCALE_START_SECONDS
    t = (seconds - VIDEO_FRAME_SCALE_START_SECONDS) / span
    return round(configured + (floor - configured) * t)


def resize_for_qwen(
    image: Image.Image, max_pixels: int, *, settings: EffectiveSettings | None = None
) -> Image.Image:
    """Fit to ``max_pixels`` on Qwen's 32-pixel grid, keeping shape; the side floor wins."""
    width, height = image.size
    current_pixels = width * height
    if current_pixels <= max_pixels:
        return image

    scale = (max_pixels / current_pixels) ** 0.5
    short_side = min(width, height)
    min_side = get_qwen_min_side_px(settings)
    if short_side * scale < min_side:
        scale = min(1.0, min_side / short_side)
    # Keeps a side scaled exactly onto the floor from rounding down a cell.
    new_width = max(32, int(width * scale + 1e-6) // 32 * 32)
    new_height = max(32, int(height * scale + 1e-6) // 32 * 32)
    return image.resize((new_width, new_height), Image.Resampling.LANCZOS)


def load_image_rgb(media_path: Path) -> tuple[list[Image.Image] | None, str | None]:
    """Pillow locks multi-frame files on Windows."""
    try:
        with Image.open(media_path) as image:
            return [displayed_image(image).convert("RGB")], None
    except Exception as exc:
        logger.error("Image read error for %s: %s", media_path.name, exc)
        return None, str(exc)


def media_kind_for(path: Path) -> MediaKind:
    """A GIF is treated as an image."""
    return "video" if path.suffix.lower() in VIDEO_EXTENSIONS else "image"


@dataclass(frozen=True)
class MediaFrames:
    """``timestamps`` is None unless there is one per frame."""

    images: list[Image.Image]
    timestamps: list[float] | None = None

    @property
    def seconds(self) -> float | None:
        """The last frame's time, which stands for the clip's length."""
        return self.timestamps[-1] if self.timestamps else None


def keyframe_count_for_seconds(
    seconds: float | None, *, settings: EffectiveSettings | None = None
) -> int:
    """Frames worth sampling for this length; short clips keep the floor."""
    if seconds is None or not math.isfinite(seconds) or seconds <= 0:
        return VIDEO_KEYFRAME_COUNT

    wanted = get_keyframes_per_second(settings) * math.ceil(seconds) + 2
    return min(max(wanted, VIDEO_KEYFRAME_COUNT), get_max_video_keyframes(settings))


def _video_fps(cap, cv2) -> float | None:
    """``None`` when the container will not say usefully."""
    fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
    if not math.isfinite(fps) or fps <= 0 or fps > MAX_PLAUSIBLE_FPS:
        return None
    return fps


def _video_seconds(fps: float | None, total_frames: int) -> float | None:
    return None if fps is None else total_frames / fps


def _frames_within(fps: float | None, max_seconds: float | None) -> int | None:
    """Frames in the opening ``max_seconds``; ``None`` means the whole clip."""
    if fps is None or max_seconds is None:
        return None
    return max(1, math.floor(max_seconds * fps))


def _capped(
    image: Image.Image,
    seconds: float | None = None,
    *,
    settings: EffectiveSettings | None = None,
) -> Image.Image:
    """Applied as read, so 4K frames are never held whole."""
    return resize_for_qwen(
        image,
        max_pixels=video_frame_max_pixels_for_seconds(seconds, settings=settings),
        settings=settings,
    )


def _read_frame_at(
    cap,
    cv2,
    frame_index: int,
    seconds: float | None = None,
    *,
    settings: EffectiveSettings | None = None,
) -> tuple[Image.Image, float] | None:
    """The time is read right after decoding the frame."""
    cap.set(cv2.CAP_PROP_POS_FRAMES, frame_index)
    ok, frame = cap.read()
    if not ok:
        return None
    presented = float(cap.get(cv2.CAP_PROP_POS_MSEC) or 0.0) / 1000
    return (
        _capped(
            Image.fromarray(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)), seconds, settings=settings
        ),
        presented,
    )


def _frame_timestamps(
    indices: list[int], presented: list[float], fps: float | None
) -> list[float] | None:
    """The decoder's times, unless they do not rise strictly; then ``index / fps``."""
    usable = all(math.isfinite(time) and time >= 0 for time in presented) and all(
        later > earlier for earlier, later in itertools.pairwise(presented)
    )
    if usable and len(presented) > 1:
        return presented
    return None if fps is None else [index / fps for index in indices]


def _seek_keyframes(
    cap,
    cv2,
    total_frames: int,
    count: int,
    fps: float | None,
    *,
    settings: EffectiveSettings | None = None,
) -> MediaFrames:
    """Ends on the real last frame."""
    seconds = _video_seconds(fps, total_frames)
    wanted = keyframe_indices(total_frames, count)
    captured = {
        index: frame
        for index in wanted
        if (frame := _read_frame_at(cap, cv2, index, seconds, settings=settings))
    }

    last_wanted = wanted[-1] if wanted else 0
    if wanted and last_wanted not in captured:
        # CAP_PROP_FRAME_COUNT overshoots the decodable tail.
        floor = max(captured, default=-1)
        limit = max(floor, last_wanted - TAIL_SEEK_LIMIT)
        for index in range(last_wanted - 1, limit, -1):
            frame = _read_frame_at(cap, cv2, index, seconds, settings=settings)
            if frame is not None:
                captured[index] = frame
                break

    indices = sorted(captured)
    return MediaFrames(
        images=[captured[index][0] for index in indices],
        timestamps=_frame_timestamps(indices, [captured[index][1] for index in indices], fps),
    )


def _streamed_keyframes(
    cap,
    cv2,
    count: int,
    limit: int | None = None,
    *,
    settings: EffectiveSettings | None = None,
) -> MediaFrames:
    """Untimed: the halving stride breaks timestamps."""
    kept: list[Image.Image] = []
    last: Image.Image | None = None
    stride = 1
    position = 0

    while limit is None or position < limit:
        ok, frame = cap.read()
        if not ok:
            break

        last = Image.fromarray(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
        if position % stride == 0:
            kept.append(last)
            if len(kept) > 2 * count:
                kept = kept[::2]
                stride *= 2
        position += 1

    if last is None:
        return MediaFrames(images=[])
    if kept[-1] is not last:
        kept.append(last)

    return MediaFrames(
        images=[
            _capped(kept[index], settings=settings) for index in keyframe_indices(len(kept), count)
        ]
    )


def extract_video_keyframes(
    video_path: Path,
    count: int | None = None,
    *,
    max_seconds: float | None = VIDEO_MAX_SECONDS,
    settings: EffectiveSettings | None = None,
) -> MediaFrames | None:
    """Evenly spaced, first and last included, over the opening ``max_seconds``.

    ``None``, or a frame rate that cannot be trusted, samples the whole clip.
    """
    import cv2

    # An unopened capture still locks the file on Windows.
    cap = cv2.VideoCapture(str(video_path))
    try:
        if not cap.isOpened():
            logger.error("Failed to open video for keyframe extraction: %s", video_path.name)
            return None

        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT)) or 0
        fps = _video_fps(cap, cv2)
        limit = _frames_within(fps, max_seconds)
        if total_frames <= 0:
            streamed = _streamed_keyframes(
                cap, cv2, count or VIDEO_KEYFRAME_COUNT, limit, settings=settings
            )
            return streamed if streamed.images else None

        if limit is not None:
            total_frames = min(total_frames, limit)
        resolved = (
            count
            if count is not None
            else keyframe_count_for_seconds(_video_seconds(fps, total_frames), settings=settings)
        )
        seeked = _seek_keyframes(cap, cv2, total_frames, resolved, fps, settings=settings)
        return seeked if seeked.images else None
    finally:
        cap.release()
