"""Remembered dialog settings for editing operations."""

from __future__ import annotations

from pydantic import BaseModel

from dataforge.engine.operation_settings import build_folder_stores
from dataforge.modules.editing.wire import (
    ResizeJobSettings,
    SplitVideoJobSettings,
    TrimVideoJobSettings,
    WatermarkJobSettings,
)

SETTINGS_MODELS: dict[str, type[BaseModel]] = {
    "watermark": WatermarkJobSettings,
    "resize": ResizeJobSettings,
    "split_video": SplitVideoJobSettings,
    "trim_video": TrimVideoJobSettings,
}

SETTINGS_STORES = build_folder_stores(SETTINGS_MODELS)
