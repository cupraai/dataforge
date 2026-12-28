import asyncio

from fastapi import APIRouter, File, HTTPException, Response, UploadFile

from dataforge.app.context import ContextDep
from dataforge.modules.editing.operations.watermark import (
    read_watermark_image_info,
    save_watermark_image,
    watermark_image_path,
)
from dataforge.modules.editing.wire import WatermarkImageInfo

router = APIRouter()


@router.get("/automation/watermark/image/info", response_model=WatermarkImageInfo)
def get_watermark_image_info() -> WatermarkImageInfo:
    return read_watermark_image_info()


@router.get(
    "/automation/watermark/image",
    response_class=Response,
    responses={200: {"content": {"image/png": {}}}, 404: {"description": "No PNG is stored"}},
)
def get_watermark_image() -> Response:
    try:
        content = watermark_image_path().read_bytes()
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="No PNG watermark is stored") from exc
    # Bytes, so an upload never replaces an open file.
    return Response(content=content, media_type="image/png", headers={"Cache-Control": "no-store"})


@router.put("/automation/watermark/image", response_model=WatermarkImageInfo)
async def put_watermark_image(
    context: ContextDep,
    file: UploadFile = File(..., description="The PNG to use as the watermark"),
) -> WatermarkImageInfo:
    try:
        return await asyncio.to_thread(save_watermark_image, file.file, claims=context.claims)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except OSError as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to save the PNG watermark: {exc}"
        ) from exc
