from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException

from dataforge.app.context import AppContext, get_context
from dataforge.app.service_probe import probe_service
from dataforge.app.service_status import same_endpoint
from dataforge.app.wire import ServiceProbeRequest, ServiceProbeResponse
from dataforge.assets.thumbnails import clear_thumbnail_cache, thumbnail_cache_stats
from dataforge.assets.wire import ThumbnailCacheCleared, ThumbnailCacheStats
from dataforge.engine.retention import prune_history
from dataforge.platform.model_server.served_model import ServedModel
from dataforge.platform.settings import InvalidSettingError
from dataforge.platform.wire import AppSettingsResponse, AppSettingsUpdate

_RETENTION_KEYS = frozenset({"job_history_days", "notification_history_days"})
_VISION_STATUS_KEYS = frozenset({"vision_base_url", "vision_model", "vision_api_key"})
_COMFY_STATUS_KEYS = frozenset({"comfy_base_url"})
_TRAINER_STATUS_KEYS = frozenset({"ai_toolkit_base_url", "fizgig_base_url"})

router = APIRouter()


@router.get("/settings", response_model=AppSettingsResponse)
def read_app_settings(context: AppContext = Depends(get_context)) -> AppSettingsResponse:
    return context.settings.describe()


@router.put("/settings", response_model=AppSettingsResponse)
def write_app_settings(
    body: AppSettingsUpdate,
    tasks: BackgroundTasks,
    context: AppContext = Depends(get_context),
) -> AppSettingsResponse:
    try:
        settings = context.settings.update(body)
    except InvalidSettingError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error

    changed = body.model_fields_set | set(body.reset)
    if _VISION_STATUS_KEYS & changed:
        context.service_status.invalidate("vision")
    if _COMFY_STATUS_KEYS & changed:
        context.service_status.invalidate("comfy")
    if _TRAINER_STATUS_KEYS & changed:
        context.training.reset_snapshot()
    if _RETENTION_KEYS & changed:
        tasks.add_task(prune_history, context.engine, context.notifications, context.settings)
    return settings


def _record_probe_result(
    context: AppContext, body: ServiceProbeRequest, result: ServiceProbeResponse
) -> None:
    effective = context.settings.effective()
    if body.service == "vision":
        typed_key = (body.api_key or "").strip()
        same_key = not typed_key or typed_key == effective.vision_api_key
        if not (same_key and same_endpoint(body.base_url, effective.vision_base_url)):
            return
        http_error = bool(result.detail and result.detail.startswith("HTTP "))
        if not result.reachable and not http_error:
            context.service_status.record_vision(
                effective,
                ServedModel(
                    problem=result.detail or "The server did not answer",
                    reachable=False,
                    loaded=False,
                ),
            )
            return
        if result.reachable and not result.models:
            context.service_status.record_vision(
                effective,
                ServedModel(
                    problem="No model is loaded on the server",
                    reachable=True,
                    loaded=False,
                ),
            )
            return
        context.service_status.record("vision", effective, reachable=result.reachable or http_error)
        context.service_status.request_refresh("vision")
    elif body.service == "comfy" and same_endpoint(body.base_url, effective.comfy_base_url):
        context.service_status.record("comfy", effective, reachable=result.reachable)
    elif (
        body.service == "ai_toolkit" and same_endpoint(body.base_url, effective.ai_toolkit_base_url)
    ) or (body.service == "fizgig" and same_endpoint(body.base_url, effective.fizgig_base_url)):
        context.training.reset_snapshot()


@router.post("/settings/probe", response_model=ServiceProbeResponse)
def probe_settings_service(
    body: ServiceProbeRequest,
    context: AppContext = Depends(get_context),
) -> ServiceProbeResponse:
    try:
        result = probe_service(
            body,
            settings=context.settings.effective(),
            probe_fizgig_fn=context.training.probe_fizgig,
        )
    except ValueError as error:
        raise HTTPException(status_code=422, detail=f"URL {error}.") from error
    _record_probe_result(context, body, result)
    return result


@router.get("/thumbnails/cache", response_model=ThumbnailCacheStats)
def read_thumbnail_cache() -> ThumbnailCacheStats:
    return thumbnail_cache_stats()


@router.delete("/thumbnails/cache", response_model=ThumbnailCacheCleared)
def delete_thumbnail_cache() -> ThumbnailCacheCleared:
    return clear_thumbnail_cache()
