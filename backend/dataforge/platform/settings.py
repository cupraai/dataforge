"""Settings the UI changes without a restart: saved > environment > default."""

from __future__ import annotations

import math
import threading
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlsplit

from pydantic import BaseModel, TypeAdapter

from dataforge.platform.constants import MEGAPIXEL
from dataforge.platform.db import Database
from dataforge.platform.env_file import env_str
from dataforge.platform.preferences import JsonPreference
from dataforge.platform.wire import (
    AppSettingsOverrides,
    AppSettingsResponse,
    AppSettingsUpdate,
    FallbackSource,
    NumberSettingState,
    SecretSettingState,
    TextSettingState,
)

APP_SETTINGS_KEY = "app_settings"
MAX_MODEL_ID_LENGTH = 200
MAX_API_KEY_LENGTH = 500

# Any key satisfies the SDK; local servers check none.
NO_API_KEY = "EMPTY"


class InvalidSettingError(ValueError):
    pass


class EffectiveSettings(BaseModel):
    vision_base_url: str = "http://127.0.0.1:8888/v1"
    vision_api_key: str = NO_API_KEY
    vision_model: str = "Qwen/Qwen4-35B-A3B"
    vision_max_tokens: int = 16384
    vision_top_k: int = 20
    # 0 = Auto: matches /props total_slots within the server's context budget.
    vision_concurrency: int = 0
    vision_video_concurrency: int = 0
    draft_caption_threshold: int = 256
    thinking_temperature: float = 1.0
    thinking_top_p: float = 0.95
    thinking_min_p: float = 0.0
    thinking_presence_penalty: float = 0.0
    thinking_repeat_penalty: float = 1.0
    instruct_temperature: float = 0.7
    instruct_top_p: float = 0.8
    instruct_min_p: float = 0.0
    instruct_presence_penalty: float = 1.5
    instruct_repeat_penalty: float = 1.0
    image_max_pixels: int = 2 * MEGAPIXEL
    video_keyframes_per_second: int = 2
    # Every frame is inlined; current vision models take 42, more than 2/s over 15s asks for.
    video_max_keyframes: int = 42
    video_frame_max_pixels: int = MEGAPIXEL
    # Qwen's 512 x 512 floor: below it a 16:9 frame comes out square.
    video_frame_min_pixels: int = 512 * 512
    comfy_base_url: str = "http://127.0.0.1:9000"
    # The Qwen-Image 2.1 release's file names; the int8 ones fit a 24 GB card.
    fill_diffusion_model: str = "qwen_image_2.1_int8_convrot.safetensors"
    fill_text_encoder: str = "qwen3vl_8b_int8_convrot.safetensors"
    fill_vae: str = "qwen_image_2.1_vae_bf16.safetensors"
    fill_turbo_lora: str = "qwen_image_2.1_turbo_lora_avg_rank_178_bf16.safetensors"
    # The base model is documented for 25-40.
    fill_quality_steps: int = 30
    # Fast keeps the CFG 1 its LoRA was distilled for.
    fill_quality_cfg: float = 3.0
    ai_toolkit_base_url: str = "http://127.0.0.1:8675"
    fizgig_base_url: str = "http://127.0.0.1:8081"
    thumbnail_cache_max_mb: int = 2048
    job_history_days: int = 30
    notification_history_days: int = 3


SETTING_DEFAULTS = EffectiveSettings()


LOOPBACK_URL_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})


def url_origin(url: str) -> tuple[str, str, int] | None:
    parts = urlsplit(url.strip())
    if parts.scheme not in {"http", "https"} or not parts.hostname:
        return None
    try:
        port = parts.port
    except ValueError:
        return None
    default_port = 443 if parts.scheme == "https" else 80
    return (parts.scheme.lower(), parts.hostname.lower(), port or default_port)


def is_loopback_url(url: str) -> bool:
    return (urlsplit(url.strip()).hostname or "").lower() in LOOPBACK_URL_HOSTS


def validate_url(value: str) -> str:
    candidate = value.strip()
    parts = urlsplit(candidate)
    if parts.scheme not in {"http", "https"} or not parts.hostname:
        raise ValueError("must be an http:// or https:// URL with a host")
    if parts.username is not None or parts.password is not None:
        raise ValueError("must not include credentials")
    if parts.query or parts.fragment:
        raise ValueError("must not include a query string or fragment")
    try:
        port = parts.port
    except ValueError:
        port = 0
    if port == 0:
        raise ValueError("must use a port from 1 to 65535")
    return candidate.rstrip("/")


def _validate_local_url(value: str) -> str:
    candidate = validate_url(value)
    if not is_loopback_url(candidate):
        raise ValueError("must point to this computer (localhost, 127.0.0.1, or ::1)")
    return candidate


def _model_id(value: str) -> str:
    candidate = value.strip()
    if not candidate:
        raise ValueError("must not be empty")
    if len(candidate) > MAX_MODEL_ID_LENGTH:
        raise ValueError(f"must be at most {MAX_MODEL_ID_LENGTH} characters")
    return candidate


def _api_key(value: str) -> str:
    candidate = value.strip()
    if not candidate:
        raise ValueError("must not be empty")
    if len(candidate) > MAX_API_KEY_LENGTH or any(char.isspace() for char in candidate):
        raise ValueError(f"must be one word of at most {MAX_API_KEY_LENGTH} characters")
    return candidate


@dataclass(frozen=True)
class _Range:
    minimum: float
    maximum: float | None = None

    def __call__(self, value: float) -> float:
        above = self.maximum is not None and value > self.maximum
        if not math.isfinite(value) or value < self.minimum or above:
            limit = f" and at most {self.maximum:g}" if self.maximum is not None else ""
            raise ValueError(f"must be at least {self.minimum:g}{limit}")
        return value


@dataclass(frozen=True)
class _Rule:
    label: str
    env_var: str
    check: Callable[[Any], Any]


def _sampling_rules(mode: str, label: str) -> dict[str, _Rule]:
    prefix = f"OPENAI_{mode.upper()}"
    return {
        f"{mode}_temperature": _Rule(f"{label} temperature", f"{prefix}_TEMPERATURE", _Range(0, 2)),
        f"{mode}_top_p": _Rule(f"{label} top-p", f"{prefix}_TOP_P", _Range(0.01, 1)),
        f"{mode}_min_p": _Rule(f"{label} min-p", f"{prefix}_MIN_P", _Range(0, 1)),
        f"{mode}_presence_penalty": _Rule(
            f"{label} presence penalty", f"{prefix}_PRESENCE_PENALTY", _Range(-2, 2)
        ),
        f"{mode}_repeat_penalty": _Rule(
            f"{label} repeat penalty", f"{prefix}_REPEAT_PENALTY", _Range(0, 2)
        ),
    }


_RULES: dict[str, _Rule] = {
    "vision_base_url": _Rule("Vision server URL", "OPENAI_API_BASE_URL", validate_url),
    "vision_api_key": _Rule("API key", "OPENAI_API_KEY", _api_key),
    "vision_model": _Rule("Vision model", "OPENAI_MODEL", _model_id),
    "vision_max_tokens": _Rule("Max tokens", "OPENAI_MAX_TOKENS", _Range(1, 1_000_000)),
    "vision_top_k": _Rule("Top-k", "OPENAI_TOP_K", _Range(0, 100_000)),
    "vision_concurrency": _Rule("Parallel requests", "OPENAI_CONCURRENCY", _Range(0, 32)),
    "vision_video_concurrency": _Rule(
        "Parallel video requests", "OPENAI_VIDEO_CONCURRENCY", _Range(0, 32)
    ),
    "draft_caption_threshold": _Rule(
        "Draft caption threshold", "DRAFT_CAPTION_THRESHOLD", _Range(1, 100_000)
    ),
    **_sampling_rules("thinking", "Thinking"),
    **_sampling_rules("instruct", "Thinking off"),
    "image_max_pixels": _Rule("Image pixel budget", "IMAGE_MAX_PIXELS", _Range(1, 100_000_000)),
    "video_keyframes_per_second": _Rule(
        "Keyframes per second", "VIDEO_KEYFRAMES_PER_SECOND", _Range(1, 60)
    ),
    "video_max_keyframes": _Rule("Max keyframes", "VIDEO_MAX_KEYFRAMES", _Range(1, 1000)),
    "video_frame_max_pixels": _Rule(
        "Frame pixel budget, short clips", "VIDEO_FRAME_MAX_PIXELS", _Range(1, 100_000_000)
    ),
    "video_frame_min_pixels": _Rule(
        "Frame pixel budget, long clips", "VIDEO_FRAME_MIN_PIXELS", _Range(1, 100_000_000)
    ),
    "comfy_base_url": _Rule("ComfyUI URL", "COMFY_BASE_URL", validate_url),
    "fill_diffusion_model": _Rule("Fill diffusion model", "COMFY_FILL_DIFFUSION_MODEL", _model_id),
    "fill_text_encoder": _Rule("Fill text encoder", "COMFY_FILL_TEXT_ENCODER", _model_id),
    "fill_vae": _Rule("Fill VAE", "COMFY_FILL_VAE", _model_id),
    "fill_turbo_lora": _Rule("Fill Turbo LoRA", "COMFY_FILL_TURBO_LORA", _model_id),
    "fill_quality_steps": _Rule("Fill Quality steps", "COMFY_FILL_QUALITY_STEPS", _Range(1, 100)),
    "fill_quality_cfg": _Rule("Fill Quality CFG", "COMFY_FILL_QUALITY_CFG", _Range(1, 10)),
    "ai_toolkit_base_url": _Rule("AI-Toolkit URL", "OSTRIS_BASE_URL", validate_url),
    "fizgig_base_url": _Rule("Fizgig URL", "FIZGIG_BASE_URL", _validate_local_url),
    "thumbnail_cache_max_mb": _Rule(
        "Thumbnail cache limit", "DATAFORGE_THUMBNAIL_CACHE_MAX_MB", _Range(0, 1_048_576)
    ),
    "job_history_days": _Rule("Job history", "DATAFORGE_JOB_HISTORY_DAYS", _Range(0, 36_500)),
    "notification_history_days": _Rule(
        "Notification history", "DATAFORGE_NOTIFICATION_HISTORY_DAYS", _Range(0, 36_500)
    ),
}

_PARSERS = {
    key: TypeAdapter(field.annotation or Any)
    for key, field in EffectiveSettings.model_fields.items()
}


def _checked(stored: AppSettingsOverrides) -> dict[str, Any]:
    valid: dict[str, Any] = {}
    for key, value in stored.model_dump(exclude_none=True).items():
        try:
            valid[key] = _RULES[key].check(value)
        except ValueError:
            continue
    return valid


def _fallback(key: str) -> tuple[Any, FallbackSource]:
    raw = env_str(_RULES[key].env_var)
    if raw:
        try:
            return _RULES[key].check(_PARSERS[key].validate_python(raw)), "env"
        except ValueError:
            pass
    return getattr(SETTING_DEFAULTS, key), "default"


def _vision_key_fallback(saved: dict[str, Any]) -> tuple[Any, FallbackSource]:
    """Never forward an env API key when the saved vision URL points to another origin."""
    fallback_url = _fallback("vision_base_url")[0]
    effective_url = saved.get("vision_base_url", fallback_url)
    if url_origin(effective_url) != url_origin(fallback_url):
        return NO_API_KEY, "default"
    return _fallback("vision_api_key")


def _validated_changes(update: AppSettingsUpdate) -> dict[str, Any]:
    changes: dict[str, Any] = dict.fromkeys(update.reset)
    for key, value in update.model_dump(exclude={"reset"}, exclude_none=True).items():
        rule = _RULES[key]
        try:
            changes[key] = rule.check(value)
        except ValueError as error:
            raise InvalidSettingError(f"{rule.label} {error}.") from None
    return changes


def resolve_env_settings() -> EffectiveSettings:
    """Resolve effective settings purely from environment variables and defaults."""
    values: dict[str, Any] = {}
    for key in _RULES:
        values[key] = _vision_key_fallback({})[0] if key == "vision_api_key" else _fallback(key)[0]
    return EffectiveSettings.model_construct(**values)


class SettingsStore:
    """In-memory snapshot of persisted app settings backed by ``preferences``."""

    def __init__(self, db: Database) -> None:
        self._db = db
        self._store: JsonPreference[AppSettingsOverrides] = JsonPreference(
            APP_SETTINGS_KEY, AppSettingsOverrides
        )
        self._write_lock = threading.Lock()
        # A snapshot keeps per-request getters off the database.
        self._saved: dict[str, Any] = {}

    def load(self) -> None:
        self._saved = _checked(self._store.get(self._db))

    def effective(self) -> EffectiveSettings:
        saved = self._saved
        values: dict[str, Any] = {}
        for key in _RULES:
            if key in saved:
                values[key] = saved[key]
            elif key == "vision_api_key":
                values[key] = _vision_key_fallback(saved)[0]
            else:
                values[key] = _fallback(key)[0]
        return EffectiveSettings.model_construct(**values)

    def _state(self, key: str) -> TextSettingState | NumberSettingState | SecretSettingState:
        rule = _RULES[key]
        saved = self._saved
        fallback, fallback_source = (
            _vision_key_fallback(saved) if key == "vision_api_key" else _fallback(key)
        )
        value = saved.get(key, fallback)
        source = "saved" if key in saved else fallback_source
        if key == "vision_api_key":
            return SecretSettingState(
                is_set=value != NO_API_KEY, source=source, fallback_source=fallback_source
            )
        state = {
            "value": value,
            "source": source,
            "fallback": fallback,
            "fallback_source": fallback_source,
        }
        if isinstance(rule.check, _Range):
            return NumberSettingState.model_validate(
                {**state, "minimum": rule.check.minimum, "maximum": rule.check.maximum}
            )
        return TextSettingState.model_validate(state)

    def describe(self) -> AppSettingsResponse:
        return AppSettingsResponse.model_validate({key: self._state(key) for key in _RULES})

    def update(self, update: AppSettingsUpdate) -> AppSettingsResponse:
        changes = _validated_changes(update)
        with self._write_lock:
            current = self._store.get(self._db)
            if "vision_base_url" in changes and changes.get("vision_api_key") is None:
                fallback_url = _fallback("vision_base_url")[0]
                old_url = current.vision_base_url or fallback_url
                new_url = changes["vision_base_url"] or fallback_url
                if url_origin(old_url) != url_origin(new_url):
                    # Do not send the old server's saved key to a different origin.
                    changes["vision_api_key"] = None
            self._saved = _checked(self._store.save(self._db, current.model_copy(update=changes)))
        return self.describe()
