"""Caption and issue facet for folder snapshots."""

from __future__ import annotations

from typing import Any

from dataforge.assets.facets import Facet, FacetContext
from dataforge.modules.captions.files import (
    NO_CAPTION_FILE,
    IssueSummary,
    caption_extension,
    caption_from_sidecar,
    issue_summary_from_sidecar,
    resolve_caption_file_name,
)

_MODEL_CAPTION_DEFAULTS: dict[str, Any] = {
    "description": None,
    "has_description": False,
    "has_caption_file": False,
    "caption_status": "none",
}


def read_captions_facet(ctx: FacetContext) -> dict[str, Any]:
    if ctx.media_type == "model":
        return dict(_MODEL_CAPTION_DEFAULTS)

    scan = ctx.scan
    sidecar_name = resolve_caption_file_name(
        ctx.media.path.stem,
        lambda candidate: candidate in scan.files,
    )
    sidecar = None if sidecar_name is None else scan.files.get(sidecar_name)
    caption = (
        NO_CAPTION_FILE
        if sidecar is None
        else caption_from_sidecar(sidecar.path, sidecar.mtime_ns, sidecar.size)
    )

    issue_sidecar = ctx.companion("caption_issue")
    issue = (
        IssueSummary([], [], False)
        if issue_sidecar is None
        else issue_summary_from_sidecar(
            issue_sidecar.path,
            issue_sidecar.mtime_ns,
            issue_sidecar.size,
        )
    )

    return {
        "description": caption.text,
        "has_description": caption.text is not None,
        "has_caption_file": caption.status != "none",
        "caption_status": caption.status,
        "caption_revision": caption.revision,
        "caption_read_error": caption.read_error,
        "caption_extension": None if sidecar is None else caption_extension(sidecar.path),
        "issue_fixes": issue.fixes,
        "rule_findings": issue.rules,
        "has_issue_file": issue.has_file,
        "issue_fixes_revision": issue.fixes_revision,
        "rule_findings_revision": issue.rules_revision,
    }


CAPTIONS_FACET = Facet(
    id="captions",
    companion_ids=("caption_txt", "caption_json", "caption_issue"),
    for_media=True,
    for_models=True,
    read=read_captions_facet,
)
