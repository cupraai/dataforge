"""Factories for external trainers whose runs the Activity panel displays."""

from __future__ import annotations

from dataforge.modules.training.fizgig import FizgigTrainer
from dataforge.modules.training.fizgig_client import FizgigTokenStore
from dataforge.modules.training.ostris_trainer import OstrisTrainer
from dataforge.modules.training.port import ExternalTrainerAdapter
from dataforge.modules.training.wire import ExternalTrainer
from dataforge.platform.settings import SettingsStore


def create_trainers(
    fizgig_tokens: FizgigTokenStore | None = None,
    *,
    settings: SettingsStore | None = None,
) -> dict[ExternalTrainer, ExternalTrainerAdapter]:
    """Build fresh external trainer adapters in display order."""
    return {
        "ai_toolkit": OstrisTrainer(settings=settings),
        "fizgig": FizgigTrainer(tokens=fizgig_tokens, settings=settings),
    }
