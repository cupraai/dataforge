"""Companion and leftover declarations owned by the editing module."""

from __future__ import annotations

from dataforge.assets.companions import (
    Companion,
    ExactNameRule,
    MarkerRule,
    SuffixRule,
    any_media,
)
from dataforge.assets.constants import (
    EDIT_BACKUP_SUFFIX,
    EDIT_SIDECAR_SUFFIX,
    EDIT_STALE_SUFFIX,
    EDIT_TEMP_SUFFIX,
    FILL_ASSETS_SUFFIX,
    WATERMARK_DIR_NAME,
)
from dataforge.modules.editing.constants import CLIPS_DIR_NAME
from dataforge.modules.editing.operations.split_video import SPLIT_STALE_MARKER, SPLIT_TEMP_MARKER
from dataforge.modules.editing.operations.strip_metadata import STRIP_TEMP_MARKER
from dataforge.modules.editing.operations.watermark import (
    WATERMARK_STALE_MARKER,
    WATERMARK_TEMP_MARKER,
)

EDITING_STATE_COMPANIONS: tuple[Companion, ...] = (
    Companion(
        id="edit_backup",
        name=SuffixRule(EDIT_BACKUP_SUFFIX),
        keyed_by="name",
        applies_to=any_media,
        moves_with_file=True,
        in_fingerprint=True,
        on_replaced="drop",
    ),
    Companion(
        id="edit_record",
        name=SuffixRule(EDIT_SIDECAR_SUFFIX),
        keyed_by="name",
        applies_to=any_media,
        moves_with_file=True,
        in_fingerprint=False,
        on_replaced="drop",
    ),
    Companion(
        id="edit_fills",
        name=SuffixRule(FILL_ASSETS_SUFFIX),
        keyed_by="name",
        applies_to=any_media,
        moves_with_file=True,
        in_fingerprint=False,
        on_replaced="drop",
    ),
)

EDITING_EXTRA_COMPANIONS: tuple[Companion, ...] = (
    Companion(
        id="watermarked_copy",
        name=ExactNameRule(),
        keyed_by="name",
        folder=WATERMARK_DIR_NAME,
        applies_to=any_media,
        moves_with_file=False,
        in_fingerprint=True,
        on_replaced="keep",
    ),
    Companion(
        id="edit_temp",
        name=SuffixRule(EDIT_TEMP_SUFFIX),
        keyed_by="name",
        moves_with_file=False,
        in_fingerprint=False,
        on_replaced="drop",
        leftover="discard",
    ),
    Companion(
        id="edit_stale",
        name=SuffixRule(EDIT_STALE_SUFFIX),
        keyed_by="name",
        moves_with_file=False,
        in_fingerprint=False,
        on_replaced="drop",
        leftover="put_back",
    ),
    Companion(
        id="edit_backup_temp",
        name=SuffixRule(f"{EDIT_BACKUP_SUFFIX}-tmp"),
        keyed_by="name",
        moves_with_file=False,
        in_fingerprint=False,
        on_replaced="drop",
        leftover="discard",
    ),
    Companion(
        id="strip_meta_temp",
        name=MarkerRule(STRIP_TEMP_MARKER, require_dot_after=True),
        keyed_by="name",
        moves_with_file=False,
        in_fingerprint=False,
        on_replaced="drop",
        leftover="discard",
    ),
    Companion(
        id="watermark_temp",
        name=MarkerRule(WATERMARK_TEMP_MARKER),
        keyed_by="name",
        folder=WATERMARK_DIR_NAME,
        moves_with_file=False,
        in_fingerprint=False,
        on_replaced="drop",
        leftover="discard",
    ),
    Companion(
        id="watermark_stale",
        name=MarkerRule(WATERMARK_STALE_MARKER),
        keyed_by="name",
        folder=WATERMARK_DIR_NAME,
        moves_with_file=False,
        in_fingerprint=False,
        on_replaced="drop",
        leftover="put_back",
    ),
    Companion(
        id="split_temp",
        name=MarkerRule(SPLIT_TEMP_MARKER),
        keyed_by="name",
        folder=CLIPS_DIR_NAME,
        moves_with_file=False,
        in_fingerprint=False,
        on_replaced="drop",
        leftover="discard",
    ),
    Companion(
        id="split_stale",
        name=MarkerRule(SPLIT_STALE_MARKER),
        keyed_by="name",
        folder=CLIPS_DIR_NAME,
        moves_with_file=False,
        in_fingerprint=False,
        on_replaced="drop",
        leftover="put_back",
    ),
)
