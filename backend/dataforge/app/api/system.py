from dataclasses import asdict

from fastapi import APIRouter

from about import describe_installation
from automation.llm import model_client
from automation.served_model import read_served_model
from openai_settings import get_openai_base_url, get_openai_model
from schemas import (
    AboutResponse,
    SystemPerformanceResponse,
    SystemSpecsResponse,
    VisionLlmInfoResponse,
)
from system_performance import get_system_performance
from system_specs import get_system_specs

router = APIRouter()


@router.get("/system/specs", response_model=SystemSpecsResponse)
def read_system_specs() -> SystemSpecsResponse:
    return SystemSpecsResponse.model_validate(asdict(get_system_specs()))


@router.get("/system/performance", response_model=SystemPerformanceResponse)
def read_system_performance() -> SystemPerformanceResponse:
    return SystemPerformanceResponse.model_validate(asdict(get_system_performance()))


@router.get("/system/vision-llm", response_model=VisionLlmInfoResponse)
def read_vision_llm_info() -> VisionLlmInfoResponse:
    configured = get_openai_model()
    with model_client() as client:
        served = read_served_model(client, configured)
    return VisionLlmInfoResponse(
        model=configured,
        base_url=get_openai_base_url(),
        served_model=served.model,
        thinking_choices=None if served.thinking is None else list(served.thinking),
        detail=served.problem,
        reachable=served.reachable,
    )


@router.get("/system/about", response_model=AboutResponse)
def read_about() -> AboutResponse:
    return describe_installation()
