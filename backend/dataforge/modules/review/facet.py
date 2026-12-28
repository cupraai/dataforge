"""Duplicate and quality findings facet for folder snapshots."""

from __future__ import annotations

from typing import Any

from dataforge.assets.facets import Facet, FacetContext
from dataforge.modules.review.duplicates import duplicate_finding_from_sidecar
from dataforge.modules.review.quality_findings import current_quality_findings


def read_review_facet(ctx: FacetContext) -> dict[str, Any]:
    duplicate_sidecar = ctx.companion("duplicate_finding")
    duplicate_finding = (
        None
        if duplicate_sidecar is None
        else duplicate_finding_from_sidecar(
            duplicate_sidecar.path,
            duplicate_sidecar.mtime_ns,
            duplicate_sidecar.size,
        )
    )

    quality_sidecar = ctx.companion("quality_finding")
    quality_findings = (
        []
        if quality_sidecar is None
        else [
            finding.model_dump()
            for finding in current_quality_findings(
                quality_sidecar.path,
                quality_sidecar.mtime_ns,
                quality_sidecar.size,
                ctx.media.mtime_ns,
                ctx.media.size,
            )
        ]
    )

    return {
        "review": {
            "duplicate_group": None if duplicate_finding is None else duplicate_finding.group,
            "has_duplicate_file": duplicate_finding is not None,
            "quality_findings": quality_findings,
        }
    }


REVIEW_FACET = Facet(
    id="review",
    companion_ids=("duplicate_finding", "quality_finding"),
    for_media=True,
    for_models=False,
    read=read_review_facet,
)
