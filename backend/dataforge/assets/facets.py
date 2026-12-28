"""Facet contract allowing each domain module to own its slice of a gallery item."""

from __future__ import annotations

import threading
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from typing import Any

from dataforge.assets.companions import CompanionRegistry
from dataforge.assets.scan import FolderScan, ScannedEntry
from dataforge.platform.context import current_service


@dataclass(frozen=True, slots=True)
class FacetContext:
    """Inputs passed to a facet when building one media or model item."""

    scan: FolderScan
    media: ScannedEntry
    media_type: str
    companions: CompanionRegistry
    resolved: Mapping[str, ScannedEntry | None] | None = None

    def companion(self, companion_id: str) -> ScannedEntry | None:
        if self.resolved is not None and companion_id in self.resolved:
            return self.resolved[companion_id]
        entry = self.companions.maybe_get(companion_id)
        if entry is None:
            return None
        return self.companions.resolve_from_scan(entry, self.media, self.scan)


@dataclass(frozen=True, slots=True)
class Facet:
    """One module's fields on a listed item plus the companion files it depends on."""

    id: str
    read: Callable[[FacetContext], dict[str, Any]]
    companion_ids: tuple[str, ...] = ()
    for_media: bool = True
    for_models: bool = False


class FacetRegistry:
    """Ordered collection of item facets assembled once at startup."""

    def __init__(self, facets: Iterable[Facet] = ()) -> None:
        self._facets: dict[str, Facet] = {}
        self.register_many(facets)

    def register(self, facet: Facet) -> None:
        if facet.id in self._facets:
            raise ValueError(f"Duplicate facet id: {facet.id}")
        self._facets[facet.id] = facet

    def register_many(self, facets: Iterable[Facet]) -> None:
        for facet in facets:
            self.register(facet)

    def all(self) -> tuple[Facet, ...]:
        return tuple(self._facets.values())

    def media_facets(self) -> tuple[Facet, ...]:
        return tuple(facet for facet in self._facets.values() if facet.for_media)

    def model_facets(self) -> tuple[Facet, ...]:
        return tuple(facet for facet in self._facets.values() if facet.for_models)

    def tracked_companion_ids(self) -> tuple[str, ...]:
        seen: dict[str, None] = {}
        for facet in self._facets.values():
            for companion_id in facet.companion_ids:
                seen.setdefault(companion_id, None)
        return tuple(seen)


_default_lock = threading.Lock()
_default_facets: FacetRegistry | None = None
_default_facets_factory: Callable[[], FacetRegistry] | None = None


def register_default_facets_factory(factory: Callable[[], FacetRegistry]) -> None:
    global _default_facets_factory
    with _default_lock:
        _default_facets_factory = factory


def set_default_facets(registry: FacetRegistry | None) -> None:
    global _default_facets
    with _default_lock:
        _default_facets = registry


def _fallback_facets() -> FacetRegistry:
    global _default_facets
    with _default_lock:
        if _default_facets is not None:
            return _default_facets
        factory = _default_facets_factory
    if factory is None:
        return FacetRegistry()
    built = factory()
    with _default_lock:
        if _default_facets is None:
            _default_facets = built
        return _default_facets


def current_facets() -> FacetRegistry:
    """Return the active :class:`FacetRegistry` (from context, else lazy default)."""
    return current_service("facets", _fallback_facets)
