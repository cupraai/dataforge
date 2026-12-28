"""Saved showcase sets: the items for a preset, reused for every LoRA showcased."""

from __future__ import annotations

from dataforge.modules.generation.constants import MAX_SHOWCASE_SETS
from dataforge.modules.generation.wire import ComfyShowcaseSet, ComfyShowcaseSetsResponse
from dataforge.platform.db import Database
from dataforge.platform.preferences import JsonPreference

SHOWCASE_SETS_KEY = "comfy_showcase_sets"

_store: JsonPreference[ComfyShowcaseSetsResponse] = JsonPreference(
    SHOWCASE_SETS_KEY, ComfyShowcaseSetsResponse, list_field=("sets", ComfyShowcaseSet)
)


class TooManyShowcaseSetsError(ValueError):
    pass


def _name_key(showcase: ComfyShowcaseSet) -> str:
    return showcase.name.casefold()


def _sorted(sets: list[ComfyShowcaseSet]) -> ComfyShowcaseSetsResponse:
    ordered: list[ComfyShowcaseSet] = sorted(sets, key=_name_key)
    return ComfyShowcaseSetsResponse(sets=ordered)


def list_showcase_sets(db: Database) -> ComfyShowcaseSetsResponse:
    return _store.get(db)


def save_showcase_set(db: Database, showcase: ComfyShowcaseSet) -> ComfyShowcaseSetsResponse:
    """Replaces a match ignoring case."""
    key = _name_key(showcase)

    def apply(current: ComfyShowcaseSetsResponse) -> ComfyShowcaseSetsResponse:
        others = [other for other in current.sets if _name_key(other) != key]
        if len(others) >= MAX_SHOWCASE_SETS:
            raise TooManyShowcaseSetsError(
                f"At most {MAX_SHOWCASE_SETS} showcase sets can be saved. Delete one first."
            )
        return _sorted([*others, showcase])

    return _store.modify(db, apply)


def delete_showcase_set(db: Database, name: str) -> ComfyShowcaseSetsResponse:
    """Removing an unsaved name changes nothing."""
    key = name.strip().casefold()
    return _store.modify(
        db, lambda current: _sorted([kept for kept in current.sets if _name_key(kept) != key])
    )
