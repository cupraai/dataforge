"""Remembered dialog settings for review operations."""

from __future__ import annotations

from pydantic import BaseModel

from dataforge.engine.operation_settings import build_folder_stores
from dataforge.modules.review.wire import CheckQualityJobSettings, FindDuplicatesJobSettings

SETTINGS_MODELS: dict[str, type[BaseModel]] = {
    "find_duplicates": FindDuplicatesJobSettings,
    "check_quality": CheckQualityJobSettings,
}

SETTINGS_STORES = build_folder_stores(SETTINGS_MODELS)
