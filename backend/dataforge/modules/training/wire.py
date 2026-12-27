from typing import Literal

from pydantic import BaseModel, Field

from dataforge.platform.wire import _FiniteModel

#: The training apps whose runs the jobs drawer shows; each has an adapter in ``external/``.
type ExternalTrainer = Literal["ai_toolkit", "fizgig"]

#: Only runs still in flight are listed, so there are no finished states.
type ExternalJobStatus = Literal["queued", "running", "paused", "saving", "stopping"]

type TrainingSampleUnit = Literal["step", "epoch"]


class ExternalJobResponse(_FiniteModel):
    """A run in an external trainer, in DataForge's terms rather than the trainer's."""

    provider: ExternalTrainer
    #: Opaque: only the trainer's own adapter reads it back.
    id: str
    name: str
    status: ExternalJobStatus
    step: int = 0
    total_steps: int | None = None
    seconds_per_step: float | None = None
    epoch: int | None = None
    total_epochs: int | None = None
    loss: float | None = None
    #: The trainer's own words on what it is doing, shown as they are.
    info: str | None = None
    #: A display label for the base model.
    model: str | None = None
    dataset_folder: str | None = None
    dataset_folder_name: str = ""
    #: Whether stopping now keeps the training done so far.
    stop_saves_checkpoint: bool = False


class ExternalTrainerState(BaseModel):
    provider: ExternalTrainer
    available: bool


class ExternalJobsResponse(BaseModel):
    jobs: list[ExternalJobResponse] = Field(default_factory=list)
    trainers: list[ExternalTrainerState] = Field(default_factory=list)
    active_count: int = 0
    #: Shared with ``ExternalJobsEvent``: the snapshot with the higher revision is newer.
    revision: int = 0


class ExternalJobStopResponse(BaseModel):
    success: bool
    message: str | None = None


class TrainingSample(BaseModel):
    path: str
    name: str
    prompt: str = ""


class TrainingSamplesResponse(BaseModel):
    """The samples of the latest sampled step or epoch, in prompt order."""

    samples: list[TrainingSample] = Field(default_factory=list)
    unit: TrainingSampleUnit = "step"
    position: int | None = None
    available: bool = False


class TrainingLossPoint(_FiniteModel):
    """The mean loss of the steps up to ``step`` since the point before."""

    step: int
    loss: float


class TrainingLossResponse(BaseModel):
    """A run's loss by step so far, thinned to a few hundred points."""

    points: list[TrainingLossPoint] = Field(default_factory=list)
    available: bool = False


class ExternalJobsEvent(ExternalJobsResponse):
    type: Literal["external_jobs"] = "external_jobs"
