"""Temporary active-context accessor for module-level service facades.

``dataforge.app.context`` installs the live ``AppContext`` here so existing module functions
(``get_connection``, ``publish``, ``claim``, and friends) keep their signatures while services
move onto ``AppContext``. Deleted in T5.3.
"""

from __future__ import annotations

import threading
from collections.abc import Callable, Generator
from contextlib import contextmanager
from contextvars import ContextVar
from typing import Any, cast

_lock = threading.Lock()
_active_context: object | None = None
_scoped_context: ContextVar[object | None] = ContextVar("dataforge_scoped_context", default=None)
_service_overrides: ContextVar[dict[str, object] | None] = ContextVar(
    "dataforge_service_overrides", default=None
)
_fallbacks: dict[str, object] = {}


def current_context() -> object | None:
    """The scoped override if set, otherwise the installed process context."""
    scoped = _scoped_context.get()
    if scoped is not None:
        return scoped
    with _lock:
        return _active_context


def set_current_context(context: object | None) -> None:
    """Install the process-wide active context (called by ``dataforge.app.context``)."""
    global _active_context
    with _lock:
        _active_context = context


@contextmanager
def use_context(context: object | None) -> Generator[None]:
    """Temporarily bind ``context`` for the current task or thread."""
    token = _scoped_context.set(context)
    try:
        yield
    finally:
        _scoped_context.reset(token)


@contextmanager
def use_service(attr: str, service: object) -> Generator[None]:
    """Temporarily override a single service slot for the current task or thread."""
    current = _service_overrides.get()
    updated = {**current, attr: service} if current is not None else {attr: service}
    token = _service_overrides.set(updated)
    try:
        yield
    finally:
        _service_overrides.reset(token)


def scoped_service_override(attr: str) -> Any | None:
    """Return the active task/thread override for ``attr``, if any."""
    overrides = _service_overrides.get()
    if overrides is not None and attr in overrides:
        return overrides[attr]
    return None


def current_service[T](attr: str, fallback_factory: Callable[[], T]) -> T:
    """Fetch ``attr`` from the active context, or lazily create a fallback instance."""
    overrides = _service_overrides.get()
    if overrides is not None and attr in overrides:
        return cast(T, overrides[attr])

    context = current_context()
    if context is not None:
        service = getattr(context, attr, None)
        if service is not None:
            return cast(T, service)

    with _lock:
        existing = _fallbacks.get(attr)
        if existing is None:
            existing = fallback_factory()
            _fallbacks[attr] = existing
        return cast(T, existing)


def fallback_service(attr: str) -> Any | None:
    """Return an already-created fallback service for ``attr``, if any."""
    with _lock:
        return _fallbacks.get(attr)


def clear_fallback_services() -> None:
    """Drop lazy fallback instances (used by tests installing a fresh context)."""
    with _lock:
        _fallbacks.clear()
