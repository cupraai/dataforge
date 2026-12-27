"""Remembered dialog settings for caption operations."""

from __future__ import annotations

from pydantic import BaseModel

from dataforge.engine.operation_settings import build_folder_stores
from dataforge.modules.captions.wire import (
    AutoCaptionJobSettings,
    BackupCaptionsJobSettings,
    EditCaptionsJobSettings,
    ReplaceCaptionsJobSettings,
    SetCaptionsJobSettings,
    VerifyCaptionsJobSettings,
)

SETTINGS_MODELS: dict[str, type[BaseModel]] = {
    "auto_caption": AutoCaptionJobSettings,
    "set_captions": SetCaptionsJobSettings,
    "replace_captions": ReplaceCaptionsJobSettings,
    "backup_captions": BackupCaptionsJobSettings,
    "verify_captions": VerifyCaptionsJobSettings,
    "edit_captions": EditCaptionsJobSettings,
}

SETTINGS_STORES = build_folder_stores(SETTINGS_MODELS)
