from __future__ import annotations

import base64
import logging
from collections.abc import Callable
from dataclasses import dataclass
from io import BytesIO
from pathlib import Path

from PIL import Image

from dataforge.assets.constants import GIF_EXTENSION
from dataforge.assets.probe.animation_frames import extract_animation_first_frame
from dataforge.assets.probe.stills import (
    MediaFrames,
    MediaKind,
    extract_video_keyframes,
    load_image_rgb,
    media_kind_for,
    resize_for_qwen,
    video_frame_max_pixels_for_seconds,
)
from dataforge.modules.captions.model_audio import AUDIO_FORMAT
from dataforge.platform.model_server.client import (
    ModelSettings,
    StreamGuard,
    run_chat_completion,
)
from dataforge.platform.settings import EffectiveSettings

logger = logging.getLogger(__name__)

JPEG_QUALITY = 85


def get_image_max_pixels(settings: EffectiveSettings) -> int:
    return settings.image_max_pixels


READ_ERROR = "read_error"
FRAME_ERROR = "frame_error"


def media_kind_max_pixels(
    media_kind: MediaKind,
    *,
    seconds: float | None = None,
    settings: EffectiveSettings,
) -> int:
    """Resolved per call so env and DB overrides apply."""
    if media_kind == "image":
        return get_image_max_pixels(settings)
    return video_frame_max_pixels_for_seconds(seconds, settings=settings)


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
    settings: EffectiveSettings,
    quality: int = JPEG_QUALITY,
) -> list[str] | None:
    encoded: list[str] = []
    for image in images:
        try:
            resized = resize_for_qwen(
                image.convert("RGB"), max_pixels=max_pixels, settings=settings
            )
            encoded.append(image_to_base64(resized, quality=quality))
        except Exception as exc:
            logger.error("Image prepare error: %s", exc)
            return None
    return encoded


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


def load_media_images(
    media_path: Path, *, settings: EffectiveSettings
) -> MediaFrames | MediaLoadError:
    """GIFs skip ``load_image_rgb``, which gives uncomposited RGB."""
    if media_kind_for(media_path) == "video":
        keyframes = extract_video_keyframes(media_path, settings=settings)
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


@dataclass(frozen=True)
class PreparedVisionMedia:
    """Decoded media plus attempt-1 JPEG base64, ready to hand straight to the model."""

    frames: MediaFrames
    images_b64: list[str]
    audio_wav: bytes | None = None
    audio_missing: bool = False


def encode_first_attempt(
    frames: MediaFrames,
    *,
    media_kind: MediaKind,
    settings: EffectiveSettings,
) -> list[str] | None:
    """Encode attempt 1 at default JPEG quality; retries re-encode at lower quality."""
    return prepare_images_for_api(
        frames.images,
        max_pixels=media_kind_max_pixels(media_kind, seconds=frames.seconds, settings=settings),
        settings=settings,
        quality=JPEG_QUALITY,
    )


def request_vision_text(
    client,
    system_prompt: str,
    frames: MediaFrames,
    user_text: str,
    *,
    media_kind: MediaKind,
    settings: ModelSettings,
    audio_wav: bytes | None = None,
    attempt: int = 1,
    prepared_b64: list[str] | None = None,
    should_cancel: Callable[[], bool] | None = None,
    stream_guard: StreamGuard | None = None,
) -> str | None:
    """``attempt`` only reaches JPEG quality; ``prepared_b64`` applies to attempt 1 alone."""
    images_b64 = (
        prepared_b64
        if attempt == 1 and prepared_b64
        else prepare_images_for_api(
            frames.images,
            max_pixels=media_kind_max_pixels(
                media_kind, seconds=frames.seconds, settings=settings.app_settings
            ),
            settings=settings.app_settings,
            quality=retry_jpeg_quality(attempt),
        )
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
        should_cancel=should_cancel,
        stream_guard=stream_guard,
    )
