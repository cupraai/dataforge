from __future__ import annotations

import base64
import itertools
import logging
import math
from dataclasses import dataclass
from io import BytesIO
from pathlib import Path
from typing import Literal

from PIL import Image

from animation_frames import extract_animation_first_frame, keyframe_indices
from app_settings import effective_settings
from automation.audio import AUDIO_FORMAT, AUDIO_MAX_SECONDS
from automation.llm import DEFAULT_MODEL_SETTINGS, ModelSettings, run_chat_completion
from constants import GIF_EXTENSION, VIDEO_EXTENSIONS
from image_io import displayed_image

logger = logging.getLogger(__name__)

JPEG_QUALITY = 85

VIDEO_KEYFRAME_COUNT = 8
# Above this, fps is usually a 90000 MPEG timescale.
MAX_PLAUSIBLE_FPS = 1000.0
# Walk back this far when CAP_PROP_FRAME_COUNT overshoots.
TAIL_SEEK_LIMIT = 32
QWEN_MIN_SIDE_PX = 512

# Only a clip's opening is captioned, so frames and audio describe the same moments.
VIDEO_MAX_SECONDS = float(AUDIO_MAX_SECONDS)

VIDEO_FRAME_SCALE_START_SECONDS = 7.0
VIDEO_FRAME_SCALE_END_SECONDS = VIDEO_MAX_SECONDS


def get_keyframes_per_second() -> int:
    return effective_settings().video_keyframes_per_second


def get_max_video_keyframes() -> int:
    return effective_settings().video_max_keyframes


def get_video_frame_max_pixels() -> int:
    return effective_settings().video_frame_max_pixels


def get_video_frame_min_pixels() -> int:
    return effective_settings().video_frame_min_pixels


def get_qwen_min_side_px() -> int:
    """Never raised above ``QWEN_MIN_SIDE_PX``."""
    aligned = max(32, (math.isqrt(get_video_frame_min_pixels()) // 32) * 32)
    return min(QWEN_MIN_SIDE_PX, aligned)


def get_image_max_pixels() -> int:
    return effective_settings().image_max_pixels


READ_ERROR = "read_error"
FRAME_ERROR = "frame_error"

MediaKind = Literal["image", "video"]


def video_frame_max_pixels_for_seconds(seconds: float | None) -> int:
    """From 7s it lerps down to the 512px-side floor at the 15s span cap."""
    configured = get_video_frame_max_pixels()
    floor = min(configured, get_video_frame_min_pixels())
    if seconds is None or not math.isfinite(seconds) or seconds <= VIDEO_FRAME_SCALE_START_SECONDS:
        return configured
    if seconds >= VIDEO_FRAME_SCALE_END_SECONDS:
        return floor
    span = VIDEO_FRAME_SCALE_END_SECONDS - VIDEO_FRAME_SCALE_START_SECONDS
    t = (seconds - VIDEO_FRAME_SCALE_START_SECONDS) / span
    return round(configured + (floor - configured) * t)


def media_kind_max_pixels(media_kind: MediaKind, *, seconds: float | None = None) -> int:
    """Resolved per call so env overrides apply."""
    if media_kind == "image":
        return get_image_max_pixels()
    return video_frame_max_pixels_for_seconds(seconds)


def resize_for_qwen(image: Image.Image, max_pixels: int) -> Image.Image:
    """Fit to ``max_pixels`` on Qwen's 32-pixel grid, keeping shape; the side floor wins."""
    width, height = image.size
    current_pixels = width * height
    if current_pixels <= max_pixels:
        return image

    scale = (max_pixels / current_pixels) ** 0.5
    short_side = min(width, height)
    min_side = get_qwen_min_side_px()
    if short_side * scale < min_side:
        scale = min(1.0, min_side / short_side)
    # Keeps a side scaled exactly onto the floor from rounding down a cell.
    new_width = max(32, int(width * scale + 1e-6) // 32 * 32)
    new_height = max(32, int(height * scale + 1e-6) // 32 * 32)
    return image.resize((new_width, new_height), Image.Resampling.LANCZOS)


def retry_jpeg_quality(attempt: int) -> int:
    """WORKAROUND: llama.cpp short-circuits identical retries."""
    return max(JPEG_QUALITY - (attempt - 1), 1)


def image_to_base64(image: Image.Image, *, quality: int = JPEG_QUALITY) -> str:
    buffered = BytesIO()
    image.save(buffered, format="JPEG", quality=quality)
    return base64.b64encode(buffered.getvalue()).decode("utf-8")


def prepare_images_for_api(
    images: list[Image.Image],
    *,
    max_pixels: int,
    quality: int = JPEG_QUALITY,
) -> list[str] | None:
    encoded: list[str] = []
    for image in images:
        try:
            resized = resize_for_qwen(image.convert("RGB"), max_pixels=max_pixels)
            encoded.append(image_to_base64(resized, quality=quality))
        except Exception as exc:
            logger.error("Image prepare error: %s", exc)
            return None
    return encoded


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


def keyframe_count_for_seconds(seconds: float | None) -> int:
    """Frames worth sampling for this length; short clips keep the floor."""
    if seconds is None or not math.isfinite(seconds) or seconds <= 0:
        return VIDEO_KEYFRAME_COUNT

    wanted = get_keyframes_per_second() * math.ceil(seconds) + 2
    return min(max(wanted, VIDEO_KEYFRAME_COUNT), get_max_video_keyframes())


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


def _capped(image: Image.Image, seconds: float | None = None) -> Image.Image:
    """Applied as read, so 4K frames are never held whole."""
    return resize_for_qwen(image, max_pixels=video_frame_max_pixels_for_seconds(seconds))


def _read_frame_at(
    cap, cv2, frame_index: int, seconds: float | None = None
) -> tuple[Image.Image, float] | None:
    """The time is read right after decoding the frame."""
    cap.set(cv2.CAP_PROP_POS_FRAMES, frame_index)
    ok, frame = cap.read()
    if not ok:
        return None
    presented = float(cap.get(cv2.CAP_PROP_POS_MSEC) or 0.0) / 1000
    return _capped(Image.fromarray(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)), seconds), presented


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


def _seek_keyframes(cap, cv2, total_frames: int, count: int, fps: float | None) -> MediaFrames:
    """Ends on the real last frame."""
    seconds = _video_seconds(fps, total_frames)
    wanted = keyframe_indices(total_frames, count)
    captured = {
        index: frame for index in wanted if (frame := _read_frame_at(cap, cv2, index, seconds))
    }

    last_wanted = wanted[-1] if wanted else 0
    if wanted and last_wanted not in captured:
        # CAP_PROP_FRAME_COUNT overshoots the decodable tail.
        floor = max(captured, default=-1)
        limit = max(floor, last_wanted - TAIL_SEEK_LIMIT)
        for index in range(last_wanted - 1, limit, -1):
            frame = _read_frame_at(cap, cv2, index, seconds)
            if frame is not None:
                captured[index] = frame
                break

    indices = sorted(captured)
    return MediaFrames(
        images=[captured[index][0] for index in indices],
        timestamps=_frame_timestamps(indices, [captured[index][1] for index in indices], fps),
    )


def _streamed_keyframes(cap, cv2, count: int, limit: int | None = None) -> MediaFrames:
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
        images=[_capped(kept[index]) for index in keyframe_indices(len(kept), count)]
    )


def extract_video_keyframes(
    video_path: Path,
    count: int | None = None,
    *,
    max_seconds: float | None = VIDEO_MAX_SECONDS,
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
            streamed = _streamed_keyframes(cap, cv2, count or VIDEO_KEYFRAME_COUNT, limit)
            return streamed if streamed.images else None

        if limit is not None:
            total_frames = min(total_frames, limit)
        resolved = (
            count
            if count is not None
            else keyframe_count_for_seconds(_video_seconds(fps, total_frames))
        )
        seeked = _seek_keyframes(cap, cv2, total_frames, resolved, fps)
        return seeked if seeked.images else None
    finally:
        cap.release()


def keyframe_sentence(frame_count: int, seconds: float | None = None) -> str:
    """Omit ``seconds`` for the unlabelled sentence."""
    if frame_count == 1:
        return "You are given a single frame. Analyze it while following the system instructions."
    if seconds is None:
        return (
            f"You are given {frame_count} keyframes in chronological order. "
            "Analyze the full video sequence while following the system instructions."
        )
    return (
        f"You are given {frame_count} keyframes in chronological order, spanning "
        f"{seconds:.1f} seconds of video and each labelled with its timestamp. "
        "Analyze the full video sequence while following the system instructions."
    )


@dataclass(frozen=True)
class MediaLoadError:
    """``status`` is the job counter key."""

    status: str
    message: str | None = None


def load_media_images(media_path: Path) -> MediaFrames | MediaLoadError:
    """GIFs skip ``load_image_rgb``, which gives uncomposited RGB."""
    if media_kind_for(media_path) == "video":
        keyframes = extract_video_keyframes(media_path)
        if keyframes is None or not keyframes.images:
            return MediaLoadError(FRAME_ERROR)
        return keyframes

    if media_path.suffix.lower() == GIF_EXTENSION:
        frame = extract_animation_first_frame(media_path)
        if frame is None:
            return MediaLoadError(READ_ERROR, "Failed to read GIF")
        return MediaFrames(images=[frame])

    images, error = load_image_rgb(media_path)
    if images is None:
        return MediaLoadError(READ_ERROR, error)
    return MediaFrames(images=images)


def audio_part(audio_wav: bytes) -> dict:
    """A wrong key is dropped silently by the server."""
    return {
        "type": "input_audio",
        "input_audio": {
            "data": base64.b64encode(audio_wav).decode("utf-8"),
            "format": AUDIO_FORMAT,
        },
    }


def timestamp_part(seconds: float) -> dict:
    """Qwen3-VL's marker; spelling and one decimal are the contract."""
    return {"type": "text", "text": f"<{seconds:.1f} seconds>"}


def vision_messages(
    system_prompt: str,
    images_b64: list[str],
    user_text: str,
    *,
    timestamps: list[float] | None = None,
    audio_wav: bytes | None = None,
) -> list[dict]:
    """Timestamps are dropped unless there is one per frame."""
    labelled = timestamps if timestamps and len(timestamps) == len(images_b64) else None

    content: list[dict] = []
    for index, encoded in enumerate(images_b64):
        if labelled is not None:
            content.append(timestamp_part(labelled[index]))
        content.append(
            {
                "type": "image_url",
                "image_url": {"url": f"data:image/jpeg;base64,{encoded}"},
            }
        )

    if audio_wav:
        content.append(audio_part(audio_wav))
    content.append({"type": "text", "text": user_text})
    return [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": content},
    ]


def request_vision_text(
    client,
    system_prompt: str,
    frames: MediaFrames,
    user_text: str,
    *,
    media_kind: MediaKind,
    settings: ModelSettings = DEFAULT_MODEL_SETTINGS,
    audio_wav: bytes | None = None,
    attempt: int = 1,
) -> str | None:
    """``attempt`` only reaches JPEG quality."""
    images_b64 = prepare_images_for_api(
        frames.images,
        max_pixels=media_kind_max_pixels(media_kind, seconds=frames.seconds),
        quality=retry_jpeg_quality(attempt),
    )
    if not images_b64:
        return None

    return run_chat_completion(
        client,
        vision_messages(
            system_prompt,
            images_b64,
            user_text,
            timestamps=frames.timestamps,
            audio_wav=audio_wav,
        ),
        settings,
    )
