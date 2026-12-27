"""Remembered dialog settings for library operations."""

from __future__ import annotations

from pydantic import BaseModel

from dataforge.engine.operation_settings import build_folder_stores
from dataforge.library.wire import BatchRenameJobSettings

SETTINGS_MODELS: dict[str, type[BaseModel]] = {
    "batch_rename": BatchRenameJobSettings,
}

SETTINGS_STORES = build_folder_stores(SETTINGS_MODELS)
