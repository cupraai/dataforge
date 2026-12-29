"""ComfyUI candidate facet for folder snapshots."""

from __future__ import annotations

from typing import Any

from dataforge.assets.candidate_pairing import (
    candidate_preset_from_sidecar,
    candidate_sidecar_name,
)
from dataforge.assets.constants import STAGING_DIR_NAME
from dataforge.assets.facets import Facet, FacetContext


def read_generation_facet(ctx: FacetContext) -> dict[str, Any]:
    candidate_entry = ctx.companion("comfy_candidate")
    candidate_record = ctx.companion("comfy_candidate_record")
    # Listing `staging/` directly (for orphaned candidates) finds the sidecar beside the file.
    if candidate_record is None and ctx.scan.folder.name == STAGING_DIR_NAME:
        candidate_record = ctx.scan.files.get(candidate_sidecar_name(ctx.media.name))
    return {
        "candidate": {
            "has_candidate": candidate_entry is not None,
            "name": None if candidate_entry is None else candidate_entry.name,
            "preset": (
                None
                if candidate_record is None
                else candidate_preset_from_sidecar(
                    candidate_record.path,
                    candidate_record.mtime_ns,
                    candidate_record.size,
                )
            ),
        }
    }


GENERATION_FACET = Facet(
    id="generation",
    companion_ids=("comfy_candidate", "comfy_candidate_record"),
    for_media=True,
    for_models=False,
    read=read_generation_facet,
)
