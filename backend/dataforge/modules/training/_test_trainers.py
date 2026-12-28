"""Stand-in trainers, so feed and route tests never reach a real one."""

from __future__ import annotations

from collections.abc import Generator
from contextlib import contextmanager
from unittest.mock import Mock, patch

from dataforge.modules.training.feed import TrainingService
from dataforge.modules.training.port import TrainerSnapshot
from dataforge.modules.training.wire import ExternalJobResponse, ExternalTrainer


def fake_trainer(
    provider: ExternalTrainer,
    *,
    available: bool = True,
    jobs: list[ExternalJobResponse] | None = None,
) -> Mock:
    trainer = Mock()
    trainer.provider = provider
    trainer.fetch_active_jobs.return_value = TrainerSnapshot(
        provider, available=available, jobs=jobs or []
    )
    return trainer


@contextmanager
def trainers_replaced(*trainers: Mock, service: TrainingService) -> Generator[None]:
    with patch.dict(
        service.trainers, {trainer.provider: trainer for trainer in trainers}, clear=True
    ):
        yield
