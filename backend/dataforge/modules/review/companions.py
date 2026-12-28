"""Companion declarations owned by the review module."""

from __future__ import annotations

from dataforge.assets.companions import Companion, SuffixRule, any_media
from dataforge.assets.constants import DUPLICATE_SIDECAR_SUFFIX, QUALITY_SIDECAR_SUFFIX

REVIEW_COMPANIONS: tuple[Companion, ...] = (
    Companion(
        id="duplicate_finding",
        name=SuffixRule(DUPLICATE_SIDECAR_SUFFIX),
        keyed_by="name",
        applies_to=any_media,
        moves_with_file=True,
        in_fingerprint=True,
        on_replaced="carry",
    ),
    Companion(
        id="quality_finding",
        name=SuffixRule(QUALITY_SIDECAR_SUFFIX),
        keyed_by="name",
        applies_to=any_media,
        moves_with_file=True,
        in_fingerprint=True,
        on_replaced="drop",
    ),
)
