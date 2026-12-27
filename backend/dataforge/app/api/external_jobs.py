from fastapi import APIRouter, HTTPException

from dataforge.modules.training.feed import read_external_jobs
from dataforge.modules.training.port import ExternalJobStopError, validate_lora_name
from dataforge.modules.training.trainers import TRAINERS
from dataforge.modules.training.wire import (
    ExternalJobsResponse,
    ExternalJobStopResponse,
    ExternalTrainer,
    TrainingLossResponse,
    TrainingSamplesResponse,
)

router = APIRouter()


@router.get("/external/jobs", response_model=ExternalJobsResponse)
def list_external_jobs() -> ExternalJobsResponse:
    return ExternalJobsResponse.model_validate(read_external_jobs())


@router.post("/external/{provider}/jobs/{job_id}/stop", response_model=ExternalJobStopResponse)
def stop_external_job(provider: ExternalTrainer, job_id: str) -> ExternalJobStopResponse:
    try:
        return TRAINERS[provider].stop_job(job_id)
    except ExternalJobStopError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error


@router.get(
    "/external/{provider}/training/{name}/samples",
    response_model=TrainingSamplesResponse,
)
def list_training_samples(provider: ExternalTrainer, name: str) -> TrainingSamplesResponse:
    _check_training_name(name)
    return TRAINERS[provider].list_samples(name)


@router.get(
    "/external/{provider}/training/{name}/loss",
    response_model=TrainingLossResponse,
)
def read_training_loss(provider: ExternalTrainer, name: str) -> TrainingLossResponse:
    _check_training_name(name)
    return TRAINERS[provider].loss_history(name)


def _check_training_name(name: str) -> None:
    try:
        validate_lora_name(name)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
