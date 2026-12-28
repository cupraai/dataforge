"""Remembered dialog settings for generation operations (per folder and per ComfyUI preset)."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from pydantic import BaseModel, Field

from dataforge.engine.operation_settings import automation_settings_key, build_folder_stores
from dataforge.modules.generation.wire import (
    ComfyGenerateOutputSettings,
    ComfyRunJobSettings,
    ComfyRunMode,
    ComfyRunPresetSettings,
    ComfyShowcaseJobSettings,
)
from dataforge.platform.comfy.workflows import ComfyWorkflowError, load_comfy_workflow
from dataforge.platform.db import Database
from dataforge.platform.preferences import (
    FolderScopedPreference,
    JsonPreference,
    validated_or_default,
)

COMFY_RUN_JOB_TYPE = "comfy_run"

SETTINGS_MODELS: dict[str, type[BaseModel]] = {
    # Seeds and all: a showcase is run again to compare, so it must repeat.
    "comfy_showcase": ComfyShowcaseJobSettings,
}

SETTINGS_STORES = build_folder_stores(SETTINGS_MODELS)


class _ComfyFolderSettings(ComfyGenerateOutputSettings):
    overwrite_candidates: bool = False


# Per-folder settings under the job's key; per-preset under ``.presets``.
COMFY_FOLDER_STORE: FolderScopedPreference[_ComfyFolderSettings] = FolderScopedPreference(
    automation_settings_key(COMFY_RUN_JOB_TYPE), _ComfyFolderSettings
)


class _ComfyPresetEnvelope(BaseModel):
    """Untyped so one corrupt preset cannot fail the rest."""

    preset: str = ""
    by_preset: dict[str, dict[str, object]] = Field(default_factory=dict)


_COMFY_STORE: JsonPreference[_ComfyPresetEnvelope] = JsonPreference(
    f"{automation_settings_key(COMFY_RUN_JOB_TYPE)}.presets", _ComfyPresetEnvelope
)


def comfy_run_generates(
    preset: str, source: Mapping[str, object] | None, mode: ComfyRunMode | None = None
) -> bool:
    """Whether the run makes new files; an unreadable preset counts as editing."""
    if mode is not None:
        return mode == "generate"
    if source is not None:
        return True
    try:
        return load_comfy_workflow(preset).generates
    except ComfyWorkflowError:
        return False


def get_comfy_run_settings_payload(db: Database, folder_key: str) -> dict[str, Any]:
    envelope = _COMFY_STORE.get(db)
    return {
        "preset": envelope.preset,
        "by_preset": {
            name: validated_or_default(ComfyRunPresetSettings, payload)
            for name, payload in envelope.by_preset.items()
        },
        **COMFY_FOLDER_STORE.get(db, folder_key).model_dump(),
    }


def remember_comfy_run_settings(db: Database, body: BaseModel, folder_key: str) -> None:
    # A file's own workflow is a one-off, not a preset.
    if getattr(body, "source", None) is not None:
        return
    run = ComfyRunJobSettings.model_validate(
        body.model_dump(include=set(ComfyRunJobSettings.model_fields))
    )
    COMFY_FOLDER_STORE.save(
        db,
        folder_key,
        _ComfyFolderSettings.model_validate(
            run.model_dump(include=set(_ComfyFolderSettings.model_fields))
        ),
    )
    envelope = _COMFY_STORE.get(db)
    payload = run.model_dump(mode="json", include=set(ComfyRunPresetSettings.model_fields))
    # An edit loads no start file, so it keeps the one the preset last generated from.
    if comfy_run_generates(run.preset, None, run.mode):
        start_path = getattr(body, "start_path", None)
    else:
        start_path = envelope.by_preset.get(run.preset, {}).get("start_path")
    _COMFY_STORE.save(
        db,
        _ComfyPresetEnvelope(
            preset=run.preset,
            by_preset={**envelope.by_preset, run.preset: {**payload, "start_path": start_path}},
        ),
    )
