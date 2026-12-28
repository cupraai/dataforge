from fastapi import APIRouter, HTTPException, Query

from dataforge.app.api._media_helpers import ErrorStatus, _http_error
from dataforge.app.api.resolve import resolve_editable_image
from dataforge.app.context import ContextDep
from dataforge.assets.edit_state import has_backup, original_path_for
from dataforge.modules.editing.color.auto import suggest_image_adjust
from dataforge.modules.editing.image import (
    IMAGE_EDIT_DIRECT_OPERATION_ID,
    read_image_edit_spec,
    revert_image_edit,
)
from dataforge.modules.editing.image import is_identity_spec as is_identity_image_spec
from dataforge.modules.editing.wire import (
    AutoAdjustResponse,
    ImageEditResponse,
    ImageEditSpec,
    ImageEditStateResponse,
)
from dataforge.platform.imaging.io import ImageReadError

router = APIRouter()

_IMAGE_EDIT_ERRORS: dict[type[Exception], ErrorStatus] = {ValueError: 400}


@router.get("/media/image-edit", response_model=ImageEditStateResponse)
def read_image_edit(
    path: str = Query(..., description="Absolute path to an image file"),
) -> ImageEditStateResponse:
    media = resolve_editable_image(path)

    return ImageEditStateResponse(
        path=str(media),
        has_backup=has_backup(media),
        spec=read_image_edit_spec(media),
    )


@router.post("/media/image-edit", response_model=ImageEditResponse)
def edit_image(
    context: ContextDep,
    path: str = Query(..., description="Absolute path to an image file"),
    body: ImageEditSpec = ...,
) -> ImageEditResponse:
    media = resolve_editable_image(path)

    if is_identity_image_spec(body):
        raise HTTPException(status_code=400, detail="This edit would not change the image")

    try:
        result = context.engine.run_and_wait(IMAGE_EDIT_DIRECT_OPERATION_ID, media, body)
        if not isinstance(result.details, ImageEditResponse):
            raise HTTPException(status_code=409, detail="The edit was cancelled")
        return result.details
    except (ValueError, ImageReadError, OSError) as exc:
        raise _http_error(exc, _IMAGE_EDIT_ERRORS) from exc


@router.post("/media/image-edit/auto", response_model=AutoAdjustResponse)
def auto_adjust_image(
    context: ContextDep,
    path: str = Query(..., description="Absolute path to an image file"),
    body: ImageEditSpec = ...,
) -> AutoAdjustResponse:
    """Read-only, so it takes no render slot."""
    source = original_path_for(resolve_editable_image(path))

    try:
        return AutoAdjustResponse(
            suggestion=suggest_image_adjust(source, body.masks, body.crop, pool=context.compute)
        )
    except (ValueError, ImageReadError, OSError) as exc:
        raise _http_error(exc, _IMAGE_EDIT_ERRORS) from exc


@router.post("/media/image-edit/revert", response_model=ImageEditResponse)
def revert_image(
    context: ContextDep,
    path: str = Query(..., description="Absolute path to an image file"),
) -> ImageEditResponse:
    media = resolve_editable_image(path)

    try:
        return revert_image_edit(media, changes=context.changes)
    except (ValueError, OSError) as exc:
        raise _http_error(exc, _IMAGE_EDIT_ERRORS) from exc
