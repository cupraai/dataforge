"""Companion declarations owned by the studio module."""

from __future__ import annotations

from dataforge.assets.companions import Companion, SuffixRule, any_media
from dataforge.assets.constants import STUDIO_TAKE_SUFFIX

STUDIO_COMPANIONS: tuple[Companion, ...] = (
    Companion(
        id="studio_take",
        name=SuffixRule(STUDIO_TAKE_SUFFIX),
        keyed_by="name",
        applies_to=any_media,
        moves_with_file=True,
        in_fingerprint=False,
        # An edited take still stands for its prompt.
        on_replaced="keep",
    ),
)
