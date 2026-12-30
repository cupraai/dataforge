"""The model a vision server answers with, and the thinking choices its chat template offers.

Read through llama.cpp's ``/v1/models`` and ``/props``, which Unsloth Studio serves as well. Other
servers do not report a template, so their choices stay unknown and each is sent as chosen.
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Generator
from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import Any

import httpx
import openai

from dataforge.platform.model_server.chat_template import supported_thinking, template_thinking
from dataforge.platform.model_server.client import ModelSettings, model_client
from dataforge.platform.model_server.settings import get_openai_model
from dataforge.platform.settings import EffectiveSettings
from dataforge.platform.wire import Thinking

logger = logging.getLogger(__name__)

# 4 s connect clears Windows localhost IPv6->IPv4 fallback (~2 s); 10 s read fits busy servers.
PROBE_TIMEOUT = httpx.Timeout(10.0, connect=4.0)
MAX_PROPS_BYTES = 1024 * 1024


@dataclass(frozen=True)
class ServedModel:
    """``thinking`` follows ``template_thinking``: ``None`` is unknown.

    ``problem`` says why no model could be named, for the user to fix; ``reachable`` is false
    only when the server did not answer at all, which no job could get past. ``loaded`` is
    false when no model is currently resident (offline, error, empty list, or unloaded entry).
    ``timed_out`` separates slow/busy timeouts from hard connection refusals; ``error_detail``
    carries the raw transport failure for transition logging.
    """

    model: str | None = None
    thinking: tuple[Thinking, ...] | None = None
    problem: str | None = None
    reachable: bool = True
    loaded: bool = True
    timed_out: bool = False
    error_detail: str | None = field(default=None, compare=False)


def _server_root(base_url: object) -> str:
    return str(base_url).rstrip("/").removesuffix("/v1")


def _router_state(entry: Any) -> str | None:
    status = getattr(entry, "status", None)
    value = status.get("value") if isinstance(status, dict) else None
    return value if isinstance(value, str) else None


def _is_loaded(entry: Any) -> bool | None:
    """A llama.cpp router and Unsloth Studio list every model they can load; a plain server does
    not say, since it lists only the one it runs."""
    loaded = getattr(entry, "loaded", None)
    if isinstance(loaded, bool):
        return loaded
    state = _router_state(entry)
    return None if state is None else state == "loaded"


def _listing_problem(exc: Exception) -> str:
    if isinstance(exc, openai.AuthenticationError | openai.PermissionDeniedError):
        return "The server refused the API key"
    if isinstance(exc, openai.APIConnectionError):
        return "The server did not answer"
    if isinstance(exc, openai.APIStatusError):
        return f"The server answered HTTP {exc.status_code}"
    return "The server's model list could not be read"


def _chat_template(client: Any, model: str, *, router: bool) -> str | None:
    response = client.get(
        f"{_server_root(client.base_url)}/props",
        cast_to=httpx.Response,
        options={"params": {"model": model} if router else {}, "timeout": PROBE_TIMEOUT},
    )
    content = getattr(response, "content", None)
    if isinstance(content, (bytes, bytearray)) and len(content) > MAX_PROPS_BYTES:
        return None
    template = response.json().get("chat_template")
    return template if isinstance(template, str) and template.strip() else None


def _error_detail(exc: Exception) -> str:
    text = str(exc).strip()
    return f"{type(exc).__name__}: {text}" if text else type(exc).__name__


def read_served_model(
    client: Any,
    configured: str,
    *,
    cached_template: tuple[str, tuple[Thinking, ...] | None] | None = None,
) -> ServedModel:
    """A server that answers any id with its loaded model gets that model named instead.

    When ``cached_template`` names ``(model_id, thinking)`` and the resolved loaded model matches
    ``model_id``, ``/props`` is skipped so steady-state polling does not refetch the chat template.
    """
    try:
        entries = {
            entry.id: entry
            for entry in client.models.list(timeout=PROBE_TIMEOUT)
            if isinstance(getattr(entry, "id", None), str)
        }
    except Exception as exc:
        logger.debug("Could not list the vision server's models: %s", exc)
        return ServedModel(
            problem=_listing_problem(exc),
            reachable=not isinstance(exc, openai.APIConnectionError),
            loaded=False,
            timed_out=isinstance(exc, openai.APITimeoutError),
            error_detail=_error_detail(exc),
        )

    if not entries:
        return ServedModel(problem="No model is loaded on the server", loaded=False)

    loaded_states = {model: _is_loaded(entry) for model, entry in entries.items()}
    loaded = [model for model, state in loaded_states.items() if state is True]
    if configured in entries:
        model = configured
    elif len(loaded) == 1:
        model = loaded[0]
    elif len(entries) == 1 and next(iter(loaded_states.values())) is not False:
        model = next(iter(entries))
    elif all(state is False for state in loaded_states.values()):
        return ServedModel(problem="No model is loaded on the server", loaded=False)
    else:
        return ServedModel(problem="The server has no single loaded model", loaded=False)

    # Reading an unloaded router model's template would load it, and Studio's describes another.
    if loaded_states[model] is False:
        return ServedModel(model, loaded=False)
    if cached_template is not None and cached_template[0] == model:
        return ServedModel(model, cached_template[1])
    try:
        template = _chat_template(client, model, router=_router_state(entries[model]) is not None)
    except Exception as exc:
        logger.debug("Could not read the chat template of %s: %s", model, exc)
        return ServedModel(model)
    return ServedModel(model, template_thinking(template) if template else None)


def resolve_thinking(client: Any, thinking: str, *, model: str) -> str:
    """What a job sends: ``thinking``, or the template's strongest choice if it lacks that one."""
    served = read_served_model(client, model)
    if served.thinking is None:
        return thinking
    resolved = supported_thinking(thinking, served.thinking)
    if resolved != thinking:
        logger.info("%s does not offer %s thinking; sending %s", served.model, thinking, resolved)
    return resolved


type ThinkingObserver = Callable[[str], None]


@contextmanager
def model_session(
    model: str | None,
    *,
    thinking: str,
    on_thinking: ThinkingObserver | None = None,
    app_settings: EffectiveSettings,
) -> Generator[tuple[Any, ModelSettings]]:
    """A job's client, and the settings each of its requests sends."""
    resolved_model = model if model is not None else get_openai_model(app_settings)
    with model_client(app_settings) as client:
        resolved = resolve_thinking(client, thinking, model=resolved_model)
        if on_thinking is not None:
            on_thinking(resolved)
        yield (
            client,
            ModelSettings(
                app_settings=app_settings,
                model=resolved_model,
                thinking=resolved,
            ),
        )
