"""Shared preference key namespace and store factory for remembered operation settings."""

from __future__ import annotations

from collections.abc import Callable

from pydantic import BaseModel

from dataforge.engine.operation import SettingsMemory
from dataforge.platform.db import Database
from dataforge.platform.preferences import FolderScopedPreference

AUTOMATION_SETTINGS_KEY_PREFIX = "automation_settings"


def automation_settings_key(job_type: str) -> str:
    return f"{AUTOMATION_SETTINGS_KEY_PREFIX}.{job_type}"


def folder_settings_memory[S: BaseModel](
    op_id: str,
    model: type[BaseModel],
    *,
    save_value: Callable[[S], BaseModel] | None = None,
) -> SettingsMemory[S]:
    """Build ``SettingsMemory`` backed by a single per-folder preference store."""
    store = FolderScopedPreference(automation_settings_key(op_id), model)

    def save(db: Database, folder_key: str, settings: S) -> None:
        value = (
            save_value(settings)
            if save_value is not None
            else model.model_validate(settings.model_dump(include=set(model.model_fields)))
        )
        store.save(db, folder_key, value)

    return SettingsMemory(
        response=model,
        load=lambda db, folder_key: store.get(db, folder_key),
        save=save,
        folder_keys=store.folder_keys,
        forget_folders=store.forget_folders,
    )
