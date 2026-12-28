"""Model header facet for folder snapshots."""

from __future__ import annotations

from typing import Any

from dataforge.assets.facets import Facet, FacetContext
from dataforge.modules.models.header import model_info


def read_models_facet(ctx: FacetContext) -> dict[str, Any]:
    info = model_info(ctx.media.path, ctx.media.mtime_ns, ctx.media.size)
    return {
        "model": {
            "kind": None if info is None else info.kind,
        }
    }


MODELS_FACET = Facet(
    id="models",
    companion_ids=(),
    for_media=False,
    for_models=True,
    read=read_models_facet,
)
