"""Lazy default-catalog slot so ``engine`` never imports ``app``."""

from __future__ import annotations

import threading
from collections.abc import Callable
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from dataforge.engine.operation import Catalog

_lock = threading.Lock()
_factory: Callable[[], Catalog] | None = None
_cached: Catalog | None = None


def register_default_catalog_factory(factory: Callable[[], Catalog]) -> None:
    """Installed by ``dataforge.app.context`` so ``engine`` resolves the catalog lazily."""
    global _factory, _cached
    with _lock:
        _factory = factory
        _cached = None


def set_default_catalog(catalog: Catalog | None) -> None:
    """Explicitly bind or clear the cached default catalog."""
    global _cached
    with _lock:
        _cached = catalog


def default_catalog() -> Catalog:
    global _cached
    with _lock:
        if _cached is not None:
            return _cached
        factory = _factory
    if factory is None:
        raise RuntimeError(
            "Operation catalog is not initialized; call dataforge.app.context.install_default_context()"
        )
    built = factory()
    with _lock:
        if _cached is None:
            _cached = built
        return _cached


def maybe_default_catalog() -> Catalog | None:
    with _lock:
        if _cached is not None:
            return _cached
        factory = _factory
    if factory is None:
        return None
    return default_catalog()
