"""What every external trainer adapter offers, in DataForge's terms.

An adapter is the only code that knows its trainer's statuses, field names, files and auth: it
returns these neutral models and raises ``ExternalJobStopError``, nothing of its own.
"""

from __future__ import annotations

import math
from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Protocol

from dataforge.modules.training.wire import (
    ExternalJobResponse,
    ExternalJobStopResponse,
    ExternalTrainer,
    TrainingLossPoint,
    TrainingLossResponse,
    TrainingSamplesResponse,
)

# A checkpoint save is one training step plus the write, which can be slow for a large model.
SAVE_MAX_WAIT_SECONDS = 1800.0
STOP_MAX_WAIT_SECONDS = 300.0
STOP_POLL_INTERVAL_SECONDS = 1.0

MAX_LORA_NAME_LENGTH = 80
INVALID_NAME_CHARACTERS = frozenset('<>:"/\\|?*')

# Enough for a card-wide graph; each point averages its steps, which also calms the noise.
LOSS_GRAPH_MAX_POINTS = 240


class ExternalJobStopError(Exception):
    """The trainer refused or failed the stop; the message is shown to the user."""


@dataclass(frozen=True)
class TrainerSnapshot:
    provider: ExternalTrainer
    available: bool
    jobs: list[ExternalJobResponse] = field(default_factory=list)


class ExternalTrainerAdapter(Protocol):
    @property
    def provider(self) -> ExternalTrainer: ...

    def fetch_active_jobs(self) -> TrainerSnapshot:
        """Never raises: an unreachable trainer is ``available=False``."""
        ...

    def stop_job(self, job_id: str) -> ExternalJobStopResponse:
        """Raises ``ExternalJobStopError``."""
        ...

    def list_samples(self, name: str) -> TrainingSamplesResponse:
        """Never raises: an unreachable trainer is ``available=False``."""
        ...

    def loss_history(self, name: str) -> TrainingLossResponse:
        """The current run's loss; never raises: an unreachable trainer is ``available=False``."""
        ...


def loss_steps_per_point(last_step: int) -> int:
    return max(1, -(-last_step // LOSS_GRAPH_MAX_POINTS))


def loss_points(steps: Iterable[tuple[int, float]]) -> list[TrainingLossPoint]:
    """Averages ``(step, loss)`` pairs into at most LOSS_GRAPH_MAX_POINTS points, in step order."""
    finite = [(step, loss) for step, loss in steps if step > 0 and math.isfinite(loss)]
    if not finite:
        return []
    # The largest step, not the last: a log whose steps start over must not lift the cap.
    per_point = loss_steps_per_point(max(step for step, _ in finite))
    buckets: dict[int, list[tuple[int, float]]] = {}
    for step, loss in finite:
        buckets.setdefault((step - 1) // per_point, []).append((step, loss))
    return [
        TrainingLossPoint(
            step=max(step for step, _ in bucket),
            loss=math.fsum(loss for _, loss in bucket) / len(bucket),
        )
        for _, bucket in sorted(buckets.items())
    ]


def validate_lora_name(name: str) -> None:
    """A run name is a file name in every trainer, so it must be one on every OS."""
    if not name:
        raise ValueError("Enter a name for the LoRA")
    if len(name) > MAX_LORA_NAME_LENGTH:
        raise ValueError(f"The LoRA name can be at most {MAX_LORA_NAME_LENGTH} characters")
    if name in {".", ".."} or any(character in INVALID_NAME_CHARACTERS for character in name):
        raise ValueError('The LoRA name cannot contain < > : " / \\ | ? *')
