"""Companion declarations owned by the captions module."""

from __future__ import annotations

from dataforge.assets.companions import Companion, SuffixRule, any_media, is_captioned_media
from dataforge.assets.constants import CAPTION_BACKUP_DIR_NAME, ISSUE_SIDECAR_SUFFIX

CAPTION_COMPANIONS: tuple[Companion, ...] = (
    Companion(
        id="caption_txt",
        name=SuffixRule(".txt"),
        keyed_by="stem",
        applies_to=is_captioned_media,
        moves_with_file=True,
        in_fingerprint=True,
        on_replaced="keep",
    ),
    Companion(
        id="caption_json",
        name=SuffixRule(".json"),
        keyed_by="stem",
        applies_to=is_captioned_media,
        moves_with_file=True,
        in_fingerprint=True,
        on_replaced="keep",
    ),
    Companion(
        id="caption_issue",
        name=SuffixRule(ISSUE_SIDECAR_SUFFIX),
        keyed_by="name",
        applies_to=any_media,
        moves_with_file=True,
        in_fingerprint=True,
        on_replaced="carry",
    ),
)

CAPTION_BACKUP_COMPANIONS: tuple[Companion, ...] = (
    Companion(
        id="caption_backup_txt",
        name=SuffixRule(".txt"),
        keyed_by="stem",
        folder=CAPTION_BACKUP_DIR_NAME,
        applies_to=is_captioned_media,
        moves_with_file=True,
        in_fingerprint=False,
        on_replaced="keep",
    ),
    Companion(
        id="caption_backup_json",
        name=SuffixRule(".json"),
        keyed_by="stem",
        folder=CAPTION_BACKUP_DIR_NAME,
        applies_to=is_captioned_media,
        moves_with_file=True,
        in_fingerprint=False,
        on_replaced="keep",
    ),
)
