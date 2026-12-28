"""Facet contract allowing each domain module to own its slice of a gallery item."""

from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from typing import Any

from dataforge.assets.companions import CompanionRegistry
from dataforge.assets.scan import FolderScan, ScannedEntry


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
