"""Read at call time, never at import."""

from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path

from dataforge.platform.data_dir import REPO_ROOT
from dataforge.platform.env_file import env_str
from dataforge.platform.settings import EffectiveSettings, resolve_env_settings

DEFAULT_WORKFLOWS_DIR = REPO_ROOT / "comfy_workflows"

#: Tracked with the code: the fill depends on their exact roles.
FILL_TEMPLATES_DIR = REPO_ROOT / "comfy_fill_templates"

# Too short a wait discards a result ComfyUI already produced.
DEFAULT_COMFY_IMAGE_TIMEOUT_SECONDS = 900.0

_MIN_IMAGE_TIMEOUT_SECONDS = 30.0

# A clip through an upscaler and an interpolator takes minutes.
DEFAULT_COMFY_VIDEO_TIMEOUT_SECONDS = 7200.0

_MIN_VIDEO_TIMEOUT_SECONDS = 60.0


def _env_seconds(name: str, default: float, minimum: float) -> float:
    raw = env_str(name)
    if not raw:
        return default
    try:
        seconds = float(raw)
    except ValueError:
        return default
    return seconds if math.isfinite(seconds) and seconds >= minimum else default


def get_comfy_base_url(settings: EffectiveSettings | None = None) -> str:
    """Origin without a trailing slash, so paths can be appended."""
    return (settings if settings is not None else resolve_env_settings()).comfy_base_url


def get_comfy_workflows_dir() -> Path:
    raw = env_str("COMFY_WORKFLOWS_DIR")
    return Path(raw).expanduser() if raw else DEFAULT_WORKFLOWS_DIR


def get_comfy_image_timeout() -> float:
    return _env_seconds(
        "COMFY_IMAGE_TIMEOUT",
        DEFAULT_COMFY_IMAGE_TIMEOUT_SECONDS,
        _MIN_IMAGE_TIMEOUT_SECONDS,
    )


def get_comfy_video_timeout() -> float:
    return _env_seconds(
        "COMFY_VIDEO_TIMEOUT",
        DEFAULT_COMFY_VIDEO_TIMEOUT_SECONDS,
        _MIN_VIDEO_TIMEOUT_SECONDS,
    )


def get_comfy_media_timeout(media_type: str | None) -> float:
    """Keyed on the source, known before the graph runs."""
    if media_type in {"video", "gif"}:
        return get_comfy_video_timeout()
    return get_comfy_image_timeout()


@dataclass(frozen=True)
class FillSettings:
    """What the fill templates load and how long they sample."""

    diffusion_model: str
    text_encoder: str
    vae: str
    turbo_lora: str
    quality_steps: int
    quality_cfg: float


def get_fill_settings(settings: EffectiveSettings | None = None) -> FillSettings:
    active = settings if settings is not None else resolve_env_settings()
    return FillSettings(
        diffusion_model=active.fill_diffusion_model,
        text_encoder=active.fill_text_encoder,
        vae=active.fill_vae,
        turbo_lora=active.fill_turbo_lora,
        quality_steps=int(active.fill_quality_steps),
        quality_cfg=float(active.fill_quality_cfg),
    )
