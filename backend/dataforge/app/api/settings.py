from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException

from dataforge.app.context import AppContext, get_context
from dataforge.app.service_probe import probe_service
from dataforge.app.wire import ServiceProbeRequest, ServiceProbeResponse
from dataforge.assets.thumbnails import clear_thumbnail_cache, thumbnail_cache_stats
from dataforge.assets.wire import ThumbnailCacheCleared, ThumbnailCacheStats
from dataforge.engine.retention import prune_history
from dataforge.platform.settings import InvalidSettingError
from dataforge.platform.wire import AppSettingsResponse, AppSettingsUpdate

_RETENTION_KEYS = frozenset({"job_history_days", "notification_history_days"})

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

    if _RETENTION_KEYS & (body.model_fields_set | set(body.reset)):
        tasks.add_task(prune_history)
    return settings


@router.post("/settings/probe", response_model=ServiceProbeResponse)
def probe_settings_service(body: ServiceProbeRequest) -> ServiceProbeResponse:
    try:
        return probe_service(body)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=f"URL {error}.") from error


@router.get("/thumbnails/cache", response_model=ThumbnailCacheStats)
def read_thumbnail_cache() -> ThumbnailCacheStats:
    return thumbnail_cache_stats()


@router.delete("/thumbnails/cache", response_model=ThumbnailCacheCleared)
def delete_thumbnail_cache() -> ThumbnailCacheCleared:
    return clear_thumbnail_cache()
