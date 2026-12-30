from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any

from dataforge.platform.env_file import env_str
from dataforge.platform.settings import EffectiveSettings

DEFAULT_TIMEOUT_SECONDS = 600.0
CONNECT_TIMEOUT_SECONDS = 10.0

# 1.0 disables the penalty and omits the key.
NEUTRAL_REPEAT_PENALTY = 1.0

DEFAULT_THINKING = "max"


@dataclass(frozen=True)
class SamplingProfile:
    temperature: float
    presence_penalty: float
    top_p: float
    min_p: float
    repeat_penalty: float


def _profile(settings: object, mode: str) -> SamplingProfile:
    return SamplingProfile(
        temperature=getattr(settings, f"{mode}_temperature"),
        presence_penalty=getattr(settings, f"{mode}_presence_penalty"),
        top_p=getattr(settings, f"{mode}_top_p"),
        min_p=getattr(settings, f"{mode}_min_p"),
        repeat_penalty=getattr(settings, f"{mode}_repeat_penalty"),
    )


def _env_float(name: str, default: float) -> float:
    raw = env_str(name)
    if not raw:
        return default
    try:
        return float(raw)
    except ValueError:
        return default


def get_openai_base_url(settings: EffectiveSettings) -> str:
    return settings.vision_base_url


def get_openai_api_key(settings: EffectiveSettings) -> str:
    return settings.vision_api_key


def get_openai_model(settings: EffectiveSettings) -> str:
    return settings.vision_model


def get_max_tokens(settings: EffectiveSettings) -> int:
    return settings.vision_max_tokens


def get_top_k(settings: EffectiveSettings) -> int:
    return settings.vision_top_k


def get_vision_concurrency(settings: EffectiveSettings) -> int:
    return settings.vision_concurrency


def get_vision_video_concurrency(settings: EffectiveSettings) -> int:
    return settings.vision_video_concurrency


def get_openai_timeout() -> float:
    timeout = _env_float("OPENAI_TIMEOUT", DEFAULT_TIMEOUT_SECONDS)
    return timeout if math.isfinite(timeout) and timeout > 0 else DEFAULT_TIMEOUT_SECONDS


def get_sampling_profile(thinking: str, *, settings: EffectiveSettings) -> SamplingProfile:
    """Thinking off samples with the instruct profile, any thinking with the thinking one."""
    return _profile(settings, "instruct" if thinking == "off" else "thinking")


def build_sampling_extra_body(
    thinking: str,
    *,
    settings: EffectiveSettings,
) -> dict[str, object]:
    profile = get_sampling_profile(thinking, settings=settings)

    extra: dict[str, object] = {
        "top_k": get_top_k(settings),
        "min_p": profile.min_p,
    }
    if profile.repeat_penalty != NEUTRAL_REPEAT_PENALTY:
        extra["repeat_penalty"] = profile.repeat_penalty
    if thinking == "off":
        # Qwen4's template raises on a level beside thinking off.
        extra["chat_template_kwargs"] = {"enable_thinking": False}
    else:
        # Gemma 4's template thinks only when asked.
        kwargs: dict[str, object] = {"enable_thinking": True}
        if thinking != "on":
            kwargs["reasoning_effort"] = thinking
            extra["reasoning_effort"] = thinking
        extra["chat_template_kwargs"] = kwargs

    return extra


def create_openai_client(settings: EffectiveSettings) -> Any:
    """``call_with_retries`` owns retries; redirects stay off to prevent SSRF pivots."""
    from openai import DefaultHttpxClient, OpenAI, Timeout

    return OpenAI(
        base_url=get_openai_base_url(settings),
        api_key=get_openai_api_key(settings),
        timeout=Timeout(get_openai_timeout(), connect=CONNECT_TIMEOUT_SECONDS),
        max_retries=0,
        http_client=DefaultHttpxClient(follow_redirects=False),
    )


def _message_str(message: Any, field: str) -> str:
    value = message.get(field) if isinstance(message, dict) else getattr(message, field, None)
    return value.strip() if isinstance(value, str) else ""


def assistant_message_text(
    message: Any,
    *,
    allow_reasoning_fallback: bool = False,
) -> str:
    """Instruct-only fallback, so chain-of-thought is never the answer."""
    content = _message_str(message, "content")
    if content:
        return content
    if allow_reasoning_fallback:
        return _message_str(message, "reasoning_content")
    return ""
