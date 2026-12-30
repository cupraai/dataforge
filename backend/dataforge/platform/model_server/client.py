from __future__ import annotations

import logging
import math
import threading
from collections.abc import Callable, Generator, Iterable
from contextlib import contextmanager
from dataclasses import dataclass
from functools import partial
from typing import Any

from dataforge.platform.model_server.settings import (
    DEFAULT_THINKING,
    assistant_message_text,
    build_sampling_extra_body,
    create_openai_client,
    get_max_tokens,
    get_openai_model,
    get_sampling_profile,
)
from dataforge.platform.settings import EffectiveSettings

logger = logging.getLogger(__name__)

MAX_MODEL_ATTEMPTS = 3

CANCEL_POLL_SECONDS = 0.1

# Prefill so hybrid Qwen models skip thinking.
INSTRUCT_THINK_PREFILL = "<think>\n\n</think>"

# Conservative verbatim-loop thresholds: impossible in valid captions, 32-frame video
# reasoning, or 12-element Ideogram JSON, while stopping runaway cycles well before 16k tokens.
LOOP_CHECK_INTERVAL_CHARS = 256
LOOP_WINDOW_CHARS = 4096
LOOP_SHORT_MAX_PERIOD = 31
LOOP_SHORT_MIN_COPIES = 12
LOOP_SHORT_MIN_CHARS = 256
LOOP_LONG_MAX_PERIOD = 512
LOOP_LONG_MIN_COPIES = 8

_CONTEXT_OVERFLOW_MARKERS = (
    "exceeds the available context size",
    "exceeds the context",
    "context length",
    "maximum context",
    "n_ctx",
)

SUCCESS = "success"
API_ERROR = "api_error"
CANCELLED = "cancelled"

# Media-flavoured openers too, so a text-only job still strips them.
_STRIPPED_PREFIXES = (
    "assistant:",
    "Here is the caption:",
    "Caption:",
    "The image shows:",
    "The video shows:",
    "The caption is:",
    "Revised caption:",
    "Output:",
)


def strip_code_fences(text: str) -> str:
    stripped = text.strip()
    if not stripped.startswith("```"):
        return stripped

    lines = stripped.splitlines()
    if lines and lines[0].startswith("```"):
        lines = lines[1:]
    if lines and lines[-1].strip() == "```":
        lines = lines[:-1]
    return "\n".join(lines).strip()


def clean_model_text(raw_text: str) -> str:
    text = raw_text.strip()

    if "</think>" in text:
        text = text.split("</think>")[-1].strip()
    if "<think>" in text:
        text = text.split("<think>")[0].strip()

    text_lower = text.lower()
    for prefix in _STRIPPED_PREFIXES:
        if text_lower.startswith(prefix.lower()):
            text = text[len(prefix) :].strip()
            break

    return text.replace("<|im_end|>", "").replace("<|endoftext|>", "").strip()


def _field(source: object, name: str) -> object:
    """Response objects and test stubs alike."""
    if isinstance(source, dict):
        return source.get(name)
    return getattr(source, name, None)


def describe_exception(exc: BaseException) -> str:
    """The ``__cause__`` chain explains more than ``str(exc)``."""
    parts: list[str] = []
    current: BaseException | None = exc
    while current is not None and len(parts) < 4:
        detail = f"{type(current).__name__}: {current}".strip()
        status = _field(current, "status_code")
        if status is not None:
            detail = f"{detail} [HTTP {status}]"
        body = _field(current, "body")
        if body:
            detail = f"{detail} body={repr(body)[:300]}"
        parts.append(detail)
        current = current.__cause__ or current.__context__

    return " <- ".join(parts)


def is_context_overflow_error(exc: BaseException) -> bool:
    """True when the server rejected the request with HTTP 400 due to context exhaustion."""
    current: BaseException | None = exc
    hops = 0
    while current is not None and hops < 4:
        if _field(current, "status_code") == 400:
            body = _field(current, "body")
            haystack = f"{current} {body or ''}".lower()
            if any(marker in haystack for marker in _CONTEXT_OVERFLOW_MARKERS):
                return True
        current = current.__cause__ or current.__context__
        hops += 1
    return False


def visible_stream_answer(content: str) -> str:
    """Visible answer text so far, excluding any inline ``<think>...</think>`` block."""
    if "</think>" in content:
        return content.split("</think>")[-1]
    if "<think>" in content:
        return ""
    return content


def detect_verbatim_loop(text: str) -> int | None:
    """Return the repeating period when ``text`` ends in a pathological verbatim cycle.

    Requires >= 12 copies covering >= 256 chars for short periods (1-31 chars), or >= 8
    identical back-to-back copies for longer periods (32-512 chars).
    """
    tail = text[-LOOP_WINDOW_CHARS:]
    length = len(tail)
    if length < LOOP_SHORT_MIN_CHARS:
        return None

    last_char = tail[-1]
    max_period = min(LOOP_LONG_MAX_PERIOD, length // LOOP_LONG_MIN_COPIES)
    for period in range(1, max_period + 1):
        if tail[length - 1 - period] != last_char:
            continue
        if period <= LOOP_SHORT_MAX_PERIOD:
            copies = max(LOOP_SHORT_MIN_COPIES, math.ceil(LOOP_SHORT_MIN_CHARS / period))
        else:
            copies = LOOP_LONG_MIN_COPIES
        span = period * copies
        if span > length:
            continue
        start = length - span
        if tail[start] != tail[start + period]:
            continue
        if tail[start : length - period] == tail[start + period : length]:
            return period
    return None


@dataclass(frozen=True)
class StreamAbort:
    """Why a streaming completion was stopped early."""

    reason: str
    #: Return accumulated text to the caller (for its own rejection check) instead of ``None``.
    return_partial: bool = False


type StreamGuard = Callable[[str, str], StreamAbort | None]


def _close_stream(stream: object) -> None:
    close = getattr(stream, "close", None)
    if close is None:
        return
    try:
        close()
    except Exception as exc:
        logger.debug("Closing the model stream failed: %s", exc)


def describe_empty_completion(response: object) -> str:
    choices = _field(response, "choices")
    if not isinstance(choices, list) or not choices:
        return "the response carried no choices"

    choice = choices[0]
    message = _field(choice, "message")
    usage = _field(response, "usage")
    content = _field(message, "content") if message is not None else None
    reasoning = _field(message, "reasoning_content") if message is not None else None

    details = [
        f"finish_reason={_field(choice, 'finish_reason')}",
        f"prompt_tokens={_field(usage, 'prompt_tokens') if usage is not None else None}",
        f"completion_tokens={_field(usage, 'completion_tokens') if usage is not None else None}",
        f"content_chars={len(content) if isinstance(content, str) else 0}",
        f"reasoning_chars={len(reasoning) if isinstance(reasoning, str) else 0}",
    ]
    return ", ".join(details)


@dataclass(frozen=True)
class ModelSettings:
    """How a job's requests ask the served model to answer; ``model`` None is the configured one."""

    app_settings: EffectiveSettings
    model: str | None = None
    thinking: str = DEFAULT_THINKING
    total_slots: int | None = None
    n_ctx: int | None = None
    on_context_overflow: Callable[[], None] | None = None


def _extract_non_streaming(
    response: object, *, resolved_model: str, thinking_off: bool
) -> str | None:
    choices = _field(response, "choices")
    choices = choices if isinstance(choices, list) else []
    raw = (
        assistant_message_text(
            _field(choices[0], "message"),
            allow_reasoning_fallback=thinking_off,
        )
        if choices
        else ""
    )
    if not raw:
        logger.error(
            "Model request to %s returned no usable text (%s)",
            resolved_model,
            describe_empty_completion(response),
        )
        return None
    return raw


def _consume_stream(
    stream: Iterable[Any],
    *,
    resolved_model: str,
    thinking_off: bool,
    should_cancel: Callable[[], bool] | None,
    stream_guard: StreamGuard | None,
) -> str | None:
    content_parts: list[str] = []
    reasoning_parts: list[str] = []
    content_len = 0
    reasoning_len = 0
    checked_content = 0
    checked_reasoning = 0
    finish_reason: object = None
    usage: object = None

    def joined(parts: list[str]) -> str:
        if len(parts) > 1:
            combined = "".join(parts)
            parts[:] = [combined]
            return combined
        return parts[0] if parts else ""

    try:
        for chunk in stream:
            if should_cancel and should_cancel():
                return None

            chunk_usage = _field(chunk, "usage")
            if chunk_usage is not None:
                usage = chunk_usage

            choices = _field(chunk, "choices")
            if not isinstance(choices, list) or not choices:
                continue
            choice = choices[0]
            chunk_finish = _field(choice, "finish_reason")
            if chunk_finish is not None:
                finish_reason = chunk_finish

            delta = _field(choice, "delta")
            if delta is None:
                continue

            content_piece = _field(delta, "content")
            if isinstance(content_piece, str) and content_piece:
                content_parts.append(content_piece)
                content_len += len(content_piece)

            reasoning_piece = _field(delta, "reasoning_content")
            if isinstance(reasoning_piece, str) and reasoning_piece:
                reasoning_parts.append(reasoning_piece)
                reasoning_len += len(reasoning_piece)

            if content_len - checked_content >= LOOP_CHECK_INTERVAL_CHARS:
                checked_content = content_len
                period = detect_verbatim_loop(joined(content_parts))
                if period is not None:
                    logger.warning(
                        "Model request to %s aborted on a repetitive content loop "
                        "(period=%s, chars=%s)",
                        resolved_model,
                        period,
                        content_len,
                    )
                    return None

            if reasoning_len - checked_reasoning >= LOOP_CHECK_INTERVAL_CHARS:
                checked_reasoning = reasoning_len
                period = detect_verbatim_loop(joined(reasoning_parts))
                if period is not None:
                    logger.warning(
                        "Model request to %s aborted on a repetitive reasoning loop "
                        "(period=%s, chars=%s)",
                        resolved_model,
                        period,
                        reasoning_len,
                    )
                    return None

            if stream_guard is not None and isinstance(content_piece, str) and content_piece:
                content_so_far = joined(content_parts)
                reasoning_so_far = joined(reasoning_parts)
                abort = stream_guard(content_so_far, reasoning_so_far)
                if abort is not None:
                    logger.info(
                        "Model request to %s stopped early (%s, chars=%s)",
                        resolved_model,
                        abort.reason,
                        content_len,
                    )
                    return content_so_far if abort.return_partial else None
    finally:
        _close_stream(stream)

    if should_cancel and should_cancel():
        return None

    content = joined(content_parts)
    reasoning = joined(reasoning_parts)
    if finish_reason == "length":
        for label, text in (("content", content), ("reasoning", reasoning)):
            period = detect_verbatim_loop(text)
            if period is not None:
                logger.warning(
                    "Model request to %s ended in a repetitive %s loop (period=%s, chars=%s)",
                    resolved_model,
                    label,
                    period,
                    len(text),
                )
                return None

    synthetic = {
        "choices": [
            {
                "finish_reason": finish_reason,
                "message": {"content": content, "reasoning_content": reasoning},
            }
        ],
        "usage": usage,
    }
    return _extract_non_streaming(
        synthetic, resolved_model=resolved_model, thinking_off=thinking_off
    )


def run_chat_completion(
    client,
    messages: list[dict],
    settings: ModelSettings,
    *,
    should_cancel: Callable[[], bool] | None = None,
    stream_guard: StreamGuard | None = None,
) -> str | None:
    thinking_off = settings.thinking == "off"
    app = settings.app_settings
    profile = get_sampling_profile(settings.thinking, settings=app)
    resolved_model = settings.model if settings.model is not None else get_openai_model(app)
    outbound = messages
    if thinking_off:
        # Helps when extra_body kwargs are ignored.
        outbound = [*messages, {"role": "assistant", "content": INSTRUCT_THINK_PREFILL}]

    try:
        response = client.chat.completions.create(
            model=resolved_model,
            messages=outbound,
            max_tokens=get_max_tokens(app),
            temperature=profile.temperature,
            top_p=profile.top_p,
            presence_penalty=profile.presence_penalty,
            stream=True,
            extra_body=build_sampling_extra_body(
                settings.thinking,
                settings=app,
            ),
        )
        if _field(response, "choices") is not None:
            return _extract_non_streaming(
                response, resolved_model=resolved_model, thinking_off=thinking_off
            )
        return _consume_stream(
            response,
            resolved_model=resolved_model,
            thinking_off=thinking_off,
            should_cancel=should_cancel,
            stream_guard=stream_guard,
        )
    except Exception as exc:
        if should_cancel and should_cancel():
            return None
        if is_context_overflow_error(exc) and settings.on_context_overflow is not None:
            settings.on_context_overflow()
        logger.error("Model request to %s failed: %s", resolved_model, describe_exception(exc))
        return None


@dataclass(frozen=True)
class ModelOutcome[T]:
    """Failed outcomes may still carry ``value`` for reporting."""

    status: str
    value: T | None = None
    message: str | None = None


def close_model_client(client: object) -> None:
    """Safe to call twice."""
    close = getattr(client, "close", None)
    if close is None:
        return

    try:
        close()
    except Exception as exc:
        logger.debug("Closing the model client failed: %s", exc)


@contextmanager
def model_client(settings: EffectiveSettings) -> Generator[Any]:
    client = create_openai_client(settings)
    try:
        yield client
    finally:
        close_model_client(client)


def _await_attempt[T](
    attempt: Callable[[], ModelOutcome[T]],
    should_cancel: Callable[[], bool],
) -> ModelOutcome[T] | None:
    """``None`` if a cancel wins the blocking socket wait."""
    outcomes: list[ModelOutcome[T]] = []
    failures: list[Exception] = []

    def run() -> None:
        try:
            outcomes.append(attempt())
        except Exception as exc:
            failures.append(exc)

    worker = threading.Thread(target=run, name="llm-model-call", daemon=True)
    worker.start()

    while worker.is_alive():
        worker.join(CANCEL_POLL_SECONDS)
        if worker.is_alive() and should_cancel():
            return None

    if failures:
        raise failures[0]

    return outcomes[0]


def call_with_retries[T](
    attempt: Callable[[int], ModelOutcome[T]],
    *,
    job_label: str,
    media_name: str,
    should_cancel: Callable[[], bool] | None = None,
    on_abandon: Callable[[], None] | None = None,
) -> ModelOutcome[T]:
    """``on_abandon`` runs if an in-flight request is dropped."""
    outcome: ModelOutcome[T] = ModelOutcome(status=API_ERROR)

    for number in range(1, MAX_MODEL_ATTEMPTS + 1):
        if should_cancel and should_cancel():
            return ModelOutcome(status=CANCELLED)

        this_attempt = partial(attempt, number)
        if should_cancel is None:
            outcome = this_attempt()
        else:
            awaited = _await_attempt(this_attempt, should_cancel)
            if awaited is None:
                logger.info(
                    "%s cancelled while waiting on the model for %s; dropping the request",
                    job_label,
                    media_name,
                )
                if on_abandon:
                    on_abandon()
                return ModelOutcome(status=CANCELLED)
            outcome = awaited

        if should_cancel and should_cancel():
            return ModelOutcome(status=CANCELLED)
        if outcome.status == SUCCESS:
            return outcome

        if number < MAX_MODEL_ATTEMPTS:
            logger.warning(
                "%s attempt %s/%s failed for %s (%s); retrying",
                job_label,
                number,
                MAX_MODEL_ATTEMPTS,
                media_name,
                outcome.status,
            )

    return outcome
