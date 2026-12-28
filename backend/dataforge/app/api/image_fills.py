import re

from fastapi import APIRouter, HTTPException, Query, Response

from dataforge.app.api._media_helpers import ErrorStatus, _http_error
from dataforge.app.api.resolve import resolve_editable_image
from dataforge.app.context import ContextDep
from dataforge.assets.edit_state import original_path_for
from dataforge.modules.editing.constants import MAX_IMAGE_FILLS
from dataforge.modules.editing.fill.chain import (
    FillMaskError,
    apply_fill_chain,
    discard_result,
    file_digest,
    preview_png_bytes,
    resolve_fill_ids,
)
from dataforge.modules.editing.fill.operations import (
    cancel_fill_operation,
    get_fill_operation,
    start_fill,
)
from dataforge.modules.editing.fill.workflow import describe_fill_presets
from dataforge.modules.editing.wire import (
    FillPresetsResponse,
    ImageFillOperationResponse,
    ImageFillRequest,
)
from dataforge.platform.comfy.client import COMFY_REQUEST_TIMEOUT_SECONDS, open_comfy_client
from dataforge.platform.comfy.workflows import ComfyWorkflowError
from dataforge.platform.imaging.io import (
    AnimatedImageError,
    ImageReadError,
    load_image_for_edit,
    refuse_animated_webp,
)

router = APIRouter()

_IMAGE_FILL_ERRORS: dict[type[Exception], ErrorStatus] = {
    AnimatedImageError: 400,
    FillMaskError: 400,
    ImageReadError: 400,
    ComfyWorkflowError: 503,
}

_FILL_ID = re.compile(r"^[0-9a-f]{32}$")

_FILL_OPERATION_ID = Query(..., description="The id the start request returned")


def _fill_operation_gone() -> HTTPException:
    return HTTPException(
        status_code=404,
        detail="This generation is no longer known; the server may have restarted.",
    )


@router.get("/media/image-fill/presets", response_model=FillPresetsResponse)
def read_fill_presets(context: ContextDep) -> FillPresetsResponse:
    """Whether Fast and Quality can run on ComfyUI, and what each lacks."""
    effective = context.settings.effective()
    with open_comfy_client(COMFY_REQUEST_TIMEOUT_SECONDS, settings=effective) as client:
        return FillPresetsResponse(presets=describe_fill_presets(client, app_settings=effective))


@router.post("/media/image-fill", response_model=ImageFillOperationResponse)
def start_image_fill(
    context: ContextDep,
    path: str = Query(..., description="Absolute path to an image file"),
    tab: str = Query("", description="Client tab id, so progress reaches the right stream"),
    body: ImageFillRequest = ...,
) -> ImageFillOperationResponse:
    """Subscribe to ``run_progress`` or poll the operation for its result."""
    media = resolve_editable_image(path)

    try:
        # Refused before a generation runs; keeping its result would be refused anyway.
        refuse_animated_webp(original_path_for(media))
        return start_fill(media, body, tab=tab or None, engine=context.engine)
    except (AnimatedImageError, FillMaskError, ImageReadError, ComfyWorkflowError, OSError) as exc:
        raise _http_error(exc, _IMAGE_FILL_ERRORS) from exc


@router.get("/media/image-fill/operation", response_model=ImageFillOperationResponse)
def read_image_fill(
    context: ContextDep,
    id: str = _FILL_OPERATION_ID,
) -> ImageFillOperationResponse:
    operation = get_fill_operation(id, engine=context.engine)
    if operation is None:
        raise _fill_operation_gone()
    return operation


@router.post("/media/image-fill/operation/cancel", response_model=ImageFillOperationResponse)
def cancel_image_fill(
    context: ContextDep,
    id: str = _FILL_OPERATION_ID,
) -> ImageFillOperationResponse:
    """Only its own ComfyUI prompt is touched."""
    operation = cancel_fill_operation(id, engine=context.engine)
    if operation is None:
        raise _fill_operation_gone()
    return operation


@router.post("/media/image-fill/discard", status_code=204)
def discard_image_fill(
    path: str = Query(..., description="Absolute path to the image the result was made for"),
    id: str = Query(..., description="The unkept result to drop"),
) -> Response:
    """Applied fills live in the edit's archive."""
    media = resolve_editable_image(path)
    if not _FILL_ID.fullmatch(id):
        raise HTTPException(status_code=400, detail="Not a fill id")
    discard_result(media, id)
    return Response(status_code=204)


def _fill_ids(raw: str) -> list[str]:
    ids = [part for part in raw.split(",") if part]
    if len(ids) > MAX_IMAGE_FILLS or not all(_FILL_ID.fullmatch(part) for part in ids):
        raise HTTPException(status_code=400, detail="Not a list of fill ids")
    return ids


@router.get("/media/image-fill/preview")
def serve_image_fill_preview(
    path: str = Query(..., description="Absolute path to an image file"),
    fills: str = Query("", description="Comma-separated fill ids, oldest first"),
) -> Response:
    """Ids are bound to the original's digest, so the bytes behind a URL never change."""
    media = resolve_editable_image(path)
    fill_ids = _fill_ids(fills)

    try:
        source = original_path_for(media)
        image, _ = load_image_for_edit(source)
        assets = resolve_fill_ids(media, fill_ids, file_digest(source))
        data = preview_png_bytes(apply_fill_chain(image, assets))
    except (ImageReadError, OSError) as exc:
        raise _http_error(exc, _IMAGE_FILL_ERRORS) from exc

    return Response(
        content=data,
        media_type="image/png",
        headers={"Cache-Control": "private, max-age=3600"},
    )
