from __future__ import annotations

import json
import threading
from collections.abc import Callable

from pydantic import BaseModel, Field, ValidationError

from dataforge.platform.db import Database, get_preference, set_preference


def validated_or_default[T: BaseModel](
    model: type[T],
    data: dict,
    *,
    list_field: tuple[str, type[BaseModel]] | None = None,
) -> T:
    """``model`` must build with no arguments."""
    try:
        return model.model_validate(data)
    except ValidationError:
        if list_field is not None:
            field_name, item_model = list_field
            raw_items = data.get(field_name)
            if isinstance(raw_items, list):
                kept = []
                for entry in raw_items:
                    try:
                        kept.append(item_model.model_validate(entry))
                    except ValidationError:
                        continue
                return model(**{field_name: kept})
        return model()


def _stored_mapping(key: str, *, db: Database | None = None) -> dict | None:
    raw = db.get_preference(key) if db is not None else get_preference(key)
    if not raw:
        return None

    try:
        data = json.loads(raw)
    except json.JSONDecodeError, RecursionError:
        return None

    return data if isinstance(data, dict) else None


class JsonPreference[T: BaseModel]:
    """``model`` must build with no arguments."""

    def __init__(
        self,
        key: str,
        model: type[T],
        *,
        list_field: tuple[str, type[BaseModel]] | None = None,
        db: Database | None = None,
    ) -> None:
        self.key = key
        self._model = model
        self._list_field = list_field
        self._db = db
        self._lock = threading.Lock()

    def _get_unlocked(self) -> T:
        data = _stored_mapping(self.key, db=self._db)
        return (
            self._model()
            if data is None
            else validated_or_default(self._model, data, list_field=self._list_field)
        )

    def _save_unlocked(self, settings: T) -> T:
        encoded = settings.model_dump_json()
        if self._db is not None:
            self._db.set_preference(self.key, encoded)
        else:
            set_preference(self.key, encoded)
        return settings

    def get(self) -> T:
        with self._lock:
            return self._get_unlocked()

    def save(self, settings: T) -> T:
        with self._lock:
            return self._save_unlocked(settings)

    def modify(self, updater: Callable[[T], T]) -> T:
        """Read, transform, and persist under one lock so concurrent writes cannot race."""
        with self._lock:
            updated = updater(self._get_unlocked())
            return self._save_unlocked(updated)

    def update(self, **changes: object) -> T:
        applied = {name: value for name, value in changes.items() if value is not None}
        return self.modify(lambda current: current.model_copy(update=applied))


class FolderScopedEnvelope(BaseModel):
    """A typed dict would fail on one corrupt folder."""

    latest: dict[str, object] | None = None
    by_folder: dict[str, dict[str, object]] = Field(default_factory=dict)


class FolderScopedPreference[T: BaseModel]:
    """``folder_key`` must already be canonical."""

    def __init__(self, key: str, model: type[T]) -> None:
        self.key = key
        self._model = model
        self._envelope: JsonPreference[FolderScopedEnvelope] = JsonPreference(
            key, FolderScopedEnvelope
        )

    def get(self, folder_key: str) -> T:
        envelope = self._envelope.get()
        payload = envelope.by_folder.get(folder_key)
        if payload is None:
            payload = envelope.latest
        return self._model() if payload is None else validated_or_default(self._model, payload)

    def folder_keys(self) -> set[str]:
        return set(self._envelope.get().by_folder)

    def forget_folders(self) -> None:
        """Keeps ``latest`` for folders opened later."""
        self._envelope.update(by_folder={})

    def latest(self) -> T:
        payload = self._envelope.get().latest
        return self._model() if payload is None else validated_or_default(self._model, payload)

    def save(self, folder_key: str, settings: T) -> T:
        payload = settings.model_dump(mode="json")
        self._envelope.modify(
            lambda envelope: envelope.model_copy(
                update={
                    "latest": payload,
                    "by_folder": {**envelope.by_folder, folder_key: payload},
                }
            )
        )
        return settings
