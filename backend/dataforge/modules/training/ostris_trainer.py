"""Ostris AI-Toolkit as an external trainer."""

from __future__ import annotations

from typing import Literal

from dataforge.modules.training.ostris import (
    fetch_active_ostris_jobs,
    stop_ostris_job_with_checkpoint,
)
from dataforge.modules.training.ostris_history import fetch_training_loss, fetch_training_samples
from dataforge.modules.training.port import TrainerSnapshot
from dataforge.modules.training.wire import (
    ExternalJobStopResponse,
    TrainingLossResponse,
    TrainingSamplesResponse,
)
from dataforge.platform.settings import EffectiveSettings, SettingsStore


class OstrisTrainer:
    provider: Literal["ai_toolkit"] = "ai_toolkit"

    def __init__(self, *, settings: SettingsStore | None = None) -> None:
        self._settings = settings

    def _effective(self) -> EffectiveSettings | None:
        return self._settings.effective() if self._settings is not None else None

    def fetch_active_jobs(self) -> TrainerSnapshot:
        return fetch_active_ostris_jobs(settings=self._effective())

    def stop_job(self, job_id: str) -> ExternalJobStopResponse:
        stop_ostris_job_with_checkpoint(job_id, settings=self._effective())
        return ExternalJobStopResponse(success=True, message="Checkpoint saved and job stopped.")

    def list_samples(self, name: str) -> TrainingSamplesResponse:
        return fetch_training_samples(name, settings=self._effective())

    def loss_history(self, name: str) -> TrainingLossResponse:
        return fetch_training_loss(name, settings=self._effective())
