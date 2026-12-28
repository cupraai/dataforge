"""Collects every module's item facet into one ordered registry."""

from __future__ import annotations

import threading

from dataforge.assets.facets import FacetRegistry
from dataforge.modules.captions.facet import CAPTIONS_FACET
from dataforge.modules.editing.facet import EDITING_FACET
from dataforge.modules.generation.facet import GENERATION_FACET
from dataforge.modules.models.facet import MODELS_FACET
from dataforge.modules.review.facet import REVIEW_FACET

_default_lock = threading.Lock()
_default_facets: FacetRegistry | None = None


def create_facets() -> FacetRegistry:
    """Build a fresh :class:`FacetRegistry` in canonical order."""
    return FacetRegistry(
        (
            CAPTIONS_FACET,
            REVIEW_FACET,
            GENERATION_FACET,
            EDITING_FACET,
            MODELS_FACET,
        )
    )


def get_default_facets() -> FacetRegistry:
    global _default_facets
    with _default_lock:
        if _default_facets is None:
            _default_facets = create_facets()
        return _default_facets
