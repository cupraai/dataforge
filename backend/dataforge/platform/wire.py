from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

from dataforge.platform.constants import MAX_RESIZE_MEGAPIXELS, MAX_RESIZE_MULTIPLE


class _FiniteModel(BaseModel):
    """Rejects NaN and Infinity in float fields across the wire."""

    model_config = ConfigDict(allow_inf_nan=False)


#: How the dialog edits a ``DataForge <name>`` node: a checkbox, whole number, number or text.
type ComfyInputKind = Literal["boolean", "integer", "number", "text"]

type ComfyInputValue = bool | int | Annotated[float, Field(allow_inf_nan=False)] | str

#: What a preset's source loader takes: a still or a clip.
type ComfySourceKind = Literal["image", "video"]

type ComfyMediaKind = Literal["image", "video", "audio"]

#: ``off`` and ``on`` switch thinking; the rest are effort levels, weakest first.
type Thinking = Literal["off", "on", "none", "low", "medium", "high", "xhigh", "max"]

type AppSettingKey = Literal[
    "vision_base_url",
    "vision_api_key",
    "vision_model",
    "vision_max_tokens",
    "vision_top_k",
    "vision_concurrency",
    "vision_video_concurrency",
    "draft_caption_threshold",
    "thinking_temperature",
    "thinking_top_p",
    "thinking_min_p",
    "thinking_presence_penalty",
    "thinking_repeat_penalty",
    "instruct_temperature",
    "instruct_top_p",
    "instruct_min_p",
    "instruct_presence_penalty",
    "instruct_repeat_penalty",
    "image_max_pixels",
    "video_keyframes_per_second",
    "video_max_keyframes",
    "video_frame_max_pixels",
    "video_frame_min_pixels",
    "comfy_base_url",
    "fill_diffusion_model",
    "fill_text_encoder",
    "fill_vae",
    "fill_turbo_lora",
    "fill_quality_steps",
    "fill_quality_cfg",
    "ai_toolkit_base_url",
    "fizgig_base_url",
    "thumbnail_cache_max_mb",
    "job_history_days",
    "notification_history_days",
]

type SettingSource = Literal["saved", "env", "default"]

type FallbackSource = Literal["env", "default"]


class TextSettingState(BaseModel):
    value: str
    source: SettingSource
    fallback: str
    fallback_source: FallbackSource


class NumberSettingState(_FiniteModel):
    value: int | float
    source: SettingSource
    fallback: int | float
    fallback_source: FallbackSource
    minimum: int | float
    maximum: int | float | None


class SecretSettingState(BaseModel):
    """Never carries the secret itself, only whether one applies and where it comes from."""

    is_set: bool
    source: SettingSource
    fallback_source: FallbackSource


class AppSettingsResponse(BaseModel):
    """``fallback`` is what a reset restores: the environment's value, else the default."""

    vision_base_url: TextSettingState
    vision_api_key: SecretSettingState
    vision_model: TextSettingState
    vision_max_tokens: NumberSettingState
    vision_top_k: NumberSettingState
    vision_concurrency: NumberSettingState
    vision_video_concurrency: NumberSettingState
    draft_caption_threshold: NumberSettingState
    thinking_temperature: NumberSettingState
    thinking_top_p: NumberSettingState
    thinking_min_p: NumberSettingState
    thinking_presence_penalty: NumberSettingState
    thinking_repeat_penalty: NumberSettingState
    instruct_temperature: NumberSettingState
    instruct_top_p: NumberSettingState
    instruct_min_p: NumberSettingState
    instruct_presence_penalty: NumberSettingState
    instruct_repeat_penalty: NumberSettingState
    image_max_pixels: NumberSettingState
    video_keyframes_per_second: NumberSettingState
    video_max_keyframes: NumberSettingState
    video_frame_max_pixels: NumberSettingState
    video_frame_min_pixels: NumberSettingState
    comfy_base_url: TextSettingState
    fill_diffusion_model: TextSettingState
    fill_text_encoder: TextSettingState
    fill_vae: TextSettingState
    fill_turbo_lora: TextSettingState
    fill_quality_steps: NumberSettingState
    fill_quality_cfg: NumberSettingState
    ai_toolkit_base_url: TextSettingState
    fizgig_base_url: TextSettingState
    thumbnail_cache_max_mb: NumberSettingState
    job_history_days: NumberSettingState
    notification_history_days: NumberSettingState


class AppSettingsOverrides(_FiniteModel):
    """``None`` means not saved, so the environment or the default applies."""

    vision_base_url: str | None = None
    vision_api_key: str | None = None
    vision_model: str | None = None
    vision_max_tokens: int | None = None
    vision_top_k: int | None = None
    vision_concurrency: int | None = None
    vision_video_concurrency: int | None = None
    draft_caption_threshold: int | None = None
    thinking_temperature: float | None = None
    thinking_top_p: float | None = None
    thinking_min_p: float | None = None
    thinking_presence_penalty: float | None = None
    thinking_repeat_penalty: float | None = None
    instruct_temperature: float | None = None
    instruct_top_p: float | None = None
    instruct_min_p: float | None = None
    instruct_presence_penalty: float | None = None
    instruct_repeat_penalty: float | None = None
    image_max_pixels: int | None = None
    video_keyframes_per_second: int | None = None
    video_max_keyframes: int | None = None
    video_frame_max_pixels: int | None = None
    video_frame_min_pixels: int | None = None
    comfy_base_url: str | None = None
    fill_diffusion_model: str | None = None
    fill_text_encoder: str | None = None
    fill_vae: str | None = None
    fill_turbo_lora: str | None = None
    fill_quality_steps: int | None = None
    fill_quality_cfg: float | None = None
    ai_toolkit_base_url: str | None = None
    fizgig_base_url: str | None = None
    thumbnail_cache_max_mb: int | None = None
    job_history_days: int | None = None
    notification_history_days: int | None = None


class AppSettingsUpdate(AppSettingsOverrides):
    """A key in both ``reset`` and the values ends up saved with the new value."""

    reset: list[AppSettingKey] = Field(default_factory=list)


#: ``setup`` is the checksum-verified build setup installs into the clone.
type FfmpegSource = Literal["setup", "path", "bundled"]

#: Which frames are scaled to the budget; the rest are only trimmed to the grid.
type ResizeMode = Literal["larger", "smaller", "both"]


class SizeFit(_FiniteModel):
    """A pixel budget at the frame's aspect, snapped to ``multiple``."""

    megapixels: float = Field(gt=0, le=MAX_RESIZE_MEGAPIXELS)
    multiple: int = Field(ge=1, le=MAX_RESIZE_MULTIPLE)
    mode: ResizeMode = "larger"


#: ``limit`` caps true peaks; ``normalize`` hits the loudness target first; ``unchanged`` can clip.
type AudioLevel = Literal["unchanged", "limit", "normalize"]


class HeartbeatEvent(BaseModel):
    """A real event rather than an SSE comment, so a quiet stream still reaches ``onmessage``."""

    type: Literal["heartbeat"] = "heartbeat"


class ResyncEvent(BaseModel):
    """Frames were dropped for this stream; anything kept current by pushes must be re-read."""

    type: Literal["resync"] = "resync"


#: Machine-readable reasons the client branches on; every other error carries ``detail`` only.
type ApiErrorCode = Literal[
    "folder_not_found",
    "media_busy",
    "caption_conflict",
    "job_undo_unavailable",
    "fill_unavailable",
]


class ApiErrorResponse(BaseModel):
    detail: str
    code: ApiErrorCode | None = None
