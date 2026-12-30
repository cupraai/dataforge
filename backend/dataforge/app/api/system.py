from dataclasses import asdict

from fastapi import APIRouter, Depends, Query

from dataforge.app.about import describe_installation
from dataforge.app.context import AppContext, get_context
from dataforge.app.wire import AboutResponse
from dataforge.modules.system.wire import (
    SystemPerformanceResponse,
    SystemSpecsResponse,
    VisionLlmInfoResponse,
)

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
    refresh: bool = Query(False, description="Bypass cache freshness and probe immediately"),
    context: AppContext = Depends(get_context),
) -> VisionLlmInfoResponse:
    return context.service_status.read_vision(context.settings.effective(), force=refresh)


@router.get("/system/about", response_model=AboutResponse)
def read_about(context: AppContext = Depends(get_context)) -> AboutResponse:
    return describe_installation(db=context.db)
