"""Companion and leftover declarations owned by the generation module."""

from __future__ import annotations

import json
import logging

from dataforge.assets.candidate_pairing import candidate_name_for, candidate_sidecar_name
from dataforge.assets.companions import (
    Companion,
    PairContext,
    PairedNameRule,
    SuffixRule,
    any_media,
)
from dataforge.assets.constants import (
    COMFY_CANDIDATE_SIDECAR_SUFFIX,
    COMFY_STALE_SUFFIX,
    STAGING_DIR_NAME,
)
from dataforge.modules.generation.constants import COMFY_TEMP_SUFFIX
from dataforge.modules.generation.wire import ComfyCandidateSidecar

logger = logging.getLogger(__name__)


def _pair_candidate_name(ctx: PairContext) -> str | None:
    return candidate_name_for(ctx.media_name, ctx.subfolder_names, ctx.folder_names)


def _pair_candidate_sidecar_name(ctx: PairContext) -> str | None:
    candidate = candidate_name_for(ctx.media_name, ctx.subfolder_names, ctx.folder_names)
    return None if candidate is None else candidate_sidecar_name(candidate)


def repoint_candidate_sidecar_bytes(raw: bytes, old_name: str, new_name: str) -> bytes:
    """Update ``source_name`` inside ``.comfy.json`` when its owner is renamed."""
    try:
        record = ComfyCandidateSidecar.model_validate(json.loads(raw.decode("utf-8")))
    except UnicodeDecodeError, ValueError:
        logger.warning("Ignoring unreadable candidate record while renaming %s", old_name)
        return raw
    if record.source_name != old_name:
        return raw
    updated = record.model_copy(update={"source_name": new_name})
    return json.dumps(updated.model_dump(), indent=2).encode("utf-8")


GENERATION_COMPANIONS: tuple[Companion, ...] = (
    Companion(
        id="comfy_candidate",
        name=PairedNameRule(),
        keyed_by="name",
        folder=STAGING_DIR_NAME,
        applies_to=any_media,
        moves_with_file=True,
        in_fingerprint=True,
        on_replaced="drop",
        pair=_pair_candidate_name,
    ),
    Companion(
        id="comfy_candidate_record",
        name=PairedNameRule(COMFY_CANDIDATE_SIDECAR_SUFFIX),
        keyed_by="name",
        folder=STAGING_DIR_NAME,
        applies_to=any_media,
        moves_with_file=True,
        in_fingerprint=True,
        on_replaced="drop",
        pair=_pair_candidate_sidecar_name,
        renamed=repoint_candidate_sidecar_bytes,
    ),
    Companion(
        id="comfy_temp",
        name=SuffixRule(COMFY_TEMP_SUFFIX),
        keyed_by="name",
        moves_with_file=False,
        in_fingerprint=False,
        on_replaced="drop",
        leftover="discard",
    ),
    Companion(
        id="comfy_stale",
        name=SuffixRule(COMFY_STALE_SUFFIX),
        keyed_by="name",
        moves_with_file=False,
        in_fingerprint=False,
        on_replaced="drop",
        leftover="put_back",
    ),
    Companion(
        id="comfy_staging_temp",
        name=SuffixRule(COMFY_TEMP_SUFFIX),
        keyed_by="name",
        folder=STAGING_DIR_NAME,
        moves_with_file=False,
        in_fingerprint=False,
        on_replaced="drop",
        leftover="discard",
    ),
    Companion(
        id="comfy_staging_stale",
        name=SuffixRule(COMFY_STALE_SUFFIX),
        keyed_by="name",
        folder=STAGING_DIR_NAME,
        moves_with_file=False,
        in_fingerprint=False,
        on_replaced="drop",
        leftover="put_back",
    ),
)
