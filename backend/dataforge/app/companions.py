"""Collects every module's companion and leftover declarations into one registry."""

from __future__ import annotations

from dataforge.assets.companions import ASSETS_COMPANIONS, CompanionRegistry
from dataforge.modules.captions.companions import CAPTION_BACKUP_COMPANIONS, CAPTION_COMPANIONS
from dataforge.modules.editing.companions import (
    EDITING_EXTRA_COMPANIONS,
    EDITING_STATE_COMPANIONS,
)
from dataforge.modules.generation.companions import GENERATION_COMPANIONS
from dataforge.modules.review.companions import REVIEW_COMPANIONS
from dataforge.modules.studio.companions import STUDIO_COMPANIONS
from dataforge.modules.timeline.companions import (
    TIMELINE_LEFTOVER_COMPANIONS,
    TIMELINE_SNAPSHOT_COMPANIONS,
)


def create_companions() -> CompanionRegistry:
    """Build a fresh :class:`CompanionRegistry` in canonical traversal order."""
    registry = CompanionRegistry()
    # Order preserves exact per-media group & fingerprint slot order:
    # captions -> findings -> edit state -> timeline snapshot -> take record -> caption backups ->
    # staged candidate + record -> watermarked copy -> all leftover rules.
    registry.register_many(CAPTION_COMPANIONS)
    registry.register_many(REVIEW_COMPANIONS)
    registry.register_many(EDITING_STATE_COMPANIONS)
    registry.register_many(TIMELINE_SNAPSHOT_COMPANIONS)
    registry.register_many(STUDIO_COMPANIONS)
    registry.register_many(CAPTION_BACKUP_COMPANIONS)
    registry.register_many(GENERATION_COMPANIONS)
    registry.register_many(EDITING_EXTRA_COMPANIONS)
    registry.register_many(TIMELINE_LEFTOVER_COMPANIONS)
    registry.register_many(ASSETS_COMPANIONS)
    return registry
