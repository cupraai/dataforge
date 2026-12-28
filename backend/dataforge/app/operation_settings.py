"""Per-folder remembered operation settings accessed strictly through the ``Catalog``."""

from __future__ import annotations

from pydantic import BaseModel

from dataforge.app.catalog import AutomationSettingsResponse, create_catalog
from dataforge.engine.operation import Catalog
from dataforge.engine.operation_settings import (
    AUTOMATION_SETTINGS_KEY_PREFIX,
    automation_settings_key,
)
from dataforge.platform.db import Database
from dataforge.platform.files.paths import preference_folder_key

__all__ = [
    "AUTOMATION_SETTINGS_KEY_PREFIX",
    "AutomationSettingsResponse",
    "automation_settings_key",
    "forget_folder_settings",
    "get_automation_settings",
    "preference_folder_key",
    "remember_job_settings",
    "remembered_folder_count",
]


def _resolved(catalog: Catalog | None) -> Catalog:
    return catalog if catalog is not None else create_catalog()


def get_automation_settings(
    db: Database, *, folder_path: str, catalog: Catalog | None = None
) -> BaseModel:
    folder_key = preference_folder_key(folder_path)
    values = {
        op.id: op.memory.load(db, folder_key)
        for op in _resolved(catalog).queued_operations()
        if op.memory is not None
    }
    return AutomationSettingsResponse.model_validate({"folder_path": folder_key, **values})


def remember_job_settings(
    db: Database,
    job_type: str,
    body: BaseModel,
    *,
    folder_path: str,
    catalog: Catalog | None = None,
) -> None:
    """Job types without remembered settings are skipped."""
    op = _resolved(catalog).maybe_get(job_type)
    if op is None or op.memory is None:
        return
    validated = op.settings.model_validate(body.model_dump())
    op.memory.save(db, preference_folder_key(folder_path), validated)


def remembered_folder_count(db: Database, catalog: Catalog | None = None) -> int:
    keys: set[str] = set()
    for op in _resolved(catalog).queued_operations():
        if op.memory is not None and op.memory.folder_keys is not None:
            keys.update(op.memory.folder_keys(db))
    return len(keys)


def forget_folder_settings(db: Database, catalog: Catalog | None = None) -> None:
    for op in _resolved(catalog).queued_operations():
        if op.memory is not None and op.memory.forget_folders is not None:
            op.memory.forget_folders(db)
