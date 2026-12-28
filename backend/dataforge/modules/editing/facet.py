"""Edit backup and watermarked copy facet for folder snapshots."""

from __future__ import annotations

from typing import Any

from dataforge.assets.facets import Facet, FacetContext


def read_editing_facet(ctx: FacetContext) -> dict[str, Any]:
    return {
        "edit": {
            "has_backup": ctx.companion("edit_backup") is not None,
            "has_watermarked_copy": ctx.companion("watermarked_copy") is not None,
        }
    }


EDITING_FACET = Facet(
    id="editing",
    companion_ids=("edit_backup", "watermarked_copy"),
    for_media=True,
    for_models=False,
    read=read_editing_facet,
)
