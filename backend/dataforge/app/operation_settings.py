"""Job settings per folder with a most-recent fallback; ComfyUI jobs remember per preset."""

from __future__ import annotations

from pydantic import BaseModel

from dataforge.app.wire import AutomationSettingsResponse
from dataforge.engine.operation_settings import (
    AUTOMATION_SETTINGS_KEY_PREFIX,
    automation_settings_key,
)
from dataforge.library import operation_settings as library_settings
from dataforge.modules.captions import operation_settings as caption_settings
from dataforge.modules.editing import operation_settings as editing_settings
from dataforge.modules.generation import operation_settings as generation_settings
from dataforge.modules.generation.operation_settings import (
    COMFY_FOLDER_STORE,
    COMFY_RUN_JOB_TYPE,
    get_comfy_run_settings_payload,
    remember_comfy_run_settings,
)
from dataforge.modules.generation.wire import ComfyRunSettingsResponse
from dataforge.modules.review import operation_settings as review_settings
from dataforge.platform.db import Database
from dataforge.platform.files.paths import preference_folder_key
from dataforge.platform.preferences import FolderScopedPreference

#: Keys are job types; jobs with no dialog are absent.
JOB_SETTINGS_MODELS: dict[str, type[BaseModel]] = {
    **caption_settings.SETTINGS_MODELS,
    **library_settings.SETTINGS_MODELS,
    **review_settings.SETTINGS_MODELS,
    **editing_settings.SETTINGS_MODELS,
    **generation_settings.SETTINGS_MODELS,
}

__all__ = [
    "AUTOMATION_SETTINGS_KEY_PREFIX",
    "COMFY_RUN_JOB_TYPE",
    "JOB_SETTINGS_MODELS",
    "automation_settings_key",
    "forget_folder_settings",
    "get_automation_settings",
    "preference_folder_key",
    "remember_job_settings",
    "remembered_folder_count",
]

_STORES: dict[str, FolderScopedPreference] = {
    **caption_settings.SETTINGS_STORES,
    **library_settings.SETTINGS_STORES,
    **review_settings.SETTINGS_STORES,
    **editing_settings.SETTINGS_STORES,
    **generation_settings.SETTINGS_STORES,
}


def get_automation_settings(db: Database, *, folder_path: str) -> AutomationSettingsResponse:
    folder_key = preference_folder_key(folder_path)
    return AutomationSettingsResponse(
        folder_path=folder_key,
        comfy_run=ComfyRunSettingsResponse(**get_comfy_run_settings_payload(db, folder_key)),
        **{job_type: store.get(db, folder_key) for job_type, store in _STORES.items()},
    )


def remember_job_settings(
    db: Database, job_type: str, body: BaseModel, *, folder_path: str
) -> None:
    """Job types with no registered model are skipped."""
    if job_type == COMFY_RUN_JOB_TYPE:
        remember_comfy_run_settings(db, body, preference_folder_key(folder_path))
        return

    model = JOB_SETTINGS_MODELS.get(job_type)
    if model is None:
        return

    settings = model.model_validate(body.model_dump(include=set(model.model_fields)))
    _STORES[job_type].save(db, preference_folder_key(folder_path), settings)


def _folder_stores() -> list[FolderScopedPreference]:
    return [*_STORES.values(), COMFY_FOLDER_STORE]


def remembered_folder_count(db: Database) -> int:
    return len(set().union(*(store.folder_keys(db) for store in _folder_stores())))


def forget_folder_settings(db: Database) -> None:
    for store in _folder_stores():
        store.forget_folders(db)
