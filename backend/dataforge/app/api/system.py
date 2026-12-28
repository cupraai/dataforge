from dataclasses import asdict

from fastapi import APIRouter, Depends

from dataforge.app.about import describe_installation
from dataforge.app.context import AppContext, get_context
from dataforge.app.wire import AboutResponse
from dataforge.modules.system.performance import get_system_performance
from dataforge.modules.system.specs import get_system_specs
from dataforge.modules.system.wire import (
    SystemPerformanceResponse,
    SystemSpecsResponse,
    VisionLlmInfoResponse,
)
from dataforge.platform.model_server.client import model_client
from dataforge.platform.model_server.served_model import read_served_model
from dataforge.platform.model_server.settings import get_openai_base_url, get_openai_model

router = APIRouter()


@router.get("/system/specs", response_model=SystemSpecsResponse)
def read_system_specs() -> SystemSpecsResponse:
    return SystemSpecsResponse.model_validate(asdict(get_system_specs()))


@router.get("/system/performance", response_model=SystemPerformanceResponse)
def read_system_performance() -> SystemPerformanceResponse:
    return SystemPerformanceResponse.model_validate(asdict(get_system_performance()))


@router.get("/system/vision-llm", response_model=VisionLlmInfoResponse)
def read_vision_llm_info(
    context: AppContext = Depends(get_context),
) -> VisionLlmInfoResponse:
    configured = get_openai_model()
    with model_client() as client:
        served = read_served_model(client, configured)
    context.service_status.record(
        "vision", context.settings.effective(), reachable=served.reachable
    )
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
