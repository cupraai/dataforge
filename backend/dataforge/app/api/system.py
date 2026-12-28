from dataclasses import asdict

from fastapi import APIRouter, Depends

from dataforge.app.about import describe_installation
from dataforge.app.context import AppContext, get_context
from dataforge.app.wire import AboutResponse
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
def read_system_specs(context: AppContext = Depends(get_context)) -> SystemSpecsResponse:
    return SystemSpecsResponse.model_validate(asdict(context.system.specs()))


@router.get("/system/performance", response_model=SystemPerformanceResponse)
def read_system_performance(
    context: AppContext = Depends(get_context),
) -> SystemPerformanceResponse:
    return SystemPerformanceResponse.model_validate(asdict(context.system.performance()))


@router.get("/system/vision-llm", response_model=VisionLlmInfoResponse)
def read_vision_llm_info(
    context: AppContext = Depends(get_context),
) -> VisionLlmInfoResponse:
    effective = context.settings.effective()
    configured = get_openai_model(effective)
    with model_client(effective) as client:
        served = read_served_model(client, configured)
    context.service_status.record("vision", effective, reachable=served.reachable)
    return VisionLlmInfoResponse(
        model=configured,
        base_url=get_openai_base_url(effective),
        served_model=served.model,
        thinking_choices=None if served.thinking is None else list(served.thinking),
        detail=served.problem,
        reachable=served.reachable,
    )


@router.get("/system/about", response_model=AboutResponse)
def read_about(context: AppContext = Depends(get_context)) -> AboutResponse:
    return describe_installation(db=context.db)
