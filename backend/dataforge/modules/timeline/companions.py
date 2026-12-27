"""Companion and leftover declarations owned by the timeline module."""

from __future__ import annotations

from dataforge.assets.companions import Companion, SuffixRule, any_media
from dataforge.assets.constants import VIDEO_PROJECT_SUFFIX
from dataforge.modules.timeline.compatible_copy import COMPATIBLE_COPY_TEMP_SUFFIX
from dataforge.modules.timeline.constants import VIDEO_PROJECT_EXPORT_TEMP_SUFFIX

TIMELINE_SNAPSHOT_COMPANIONS: tuple[Companion, ...] = (
    Companion(
        id="video_project_snapshot",
        name=SuffixRule(VIDEO_PROJECT_SUFFIX),
        keyed_by="name",
        applies_to=any_media,
        moves_with_file=True,
        in_fingerprint=False,
        on_replaced="drop",
    ),
)

TIMELINE_LEFTOVER_COMPANIONS: tuple[Companion, ...] = (
    Companion(
        id="export_temp",
        name=SuffixRule(VIDEO_PROJECT_EXPORT_TEMP_SUFFIX),
        keyed_by="name",
        moves_with_file=False,
        in_fingerprint=False,
        on_replaced="drop",
        leftover="discard",
    ),
    Companion(
        id="compat_copy_temp",
        name=SuffixRule(COMPATIBLE_COPY_TEMP_SUFFIX),
        keyed_by="name",
        moves_with_file=False,
        in_fingerprint=False,
        on_replaced="drop",
        leftover="discard",
    ),
)
