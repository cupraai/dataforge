"""Shared preference key namespace and store factory for remembered operation settings."""

from __future__ import annotations

from collections.abc import Mapping

from pydantic import BaseModel

from dataforge.platform.preferences import FolderScopedPreference

AUTOMATION_SETTINGS_KEY_PREFIX = "automation_settings"


def automation_settings_key(job_type: str) -> str:
    return f"{AUTOMATION_SETTINGS_KEY_PREFIX}.{job_type}"


def build_folder_stores(
    models: Mapping[str, type[BaseModel]],
) -> dict[str, FolderScopedPreference]:
    return {
        job_type: FolderScopedPreference(automation_settings_key(job_type), model)
        for job_type, model in models.items()
    }
