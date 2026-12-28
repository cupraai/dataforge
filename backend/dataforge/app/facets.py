"""Collects every module's item facet into one ordered registry."""

from __future__ import annotations

from dataforge.assets.facets import FacetRegistry
from dataforge.modules.captions.facet import CAPTIONS_FACET
from dataforge.modules.editing.facet import EDITING_FACET
from dataforge.modules.generation.facet import GENERATION_FACET
from dataforge.modules.models.facet import MODELS_FACET
from dataforge.modules.review.facet import REVIEW_FACET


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
