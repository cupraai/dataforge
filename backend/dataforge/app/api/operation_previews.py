from fastapi import APIRouter, HTTPException, Query

from dataforge.app.api.resolve import resolve_folder
from dataforge.engine.scope import resolve_selected_media
from dataforge.modules.captions.operations.auto_caption import preview_auto_caption
from dataforge.modules.captions.operations.backup_captions import preview_restore_captions
from dataforge.modules.captions.operations.edit_captions import preview_caption_edits
from dataforge.modules.captions.operations.replace_captions import preview_caption_replacements
from dataforge.modules.captions.wire import (
    AutoCaptionPreviewRequest,
    AutoCaptionPreviewResponse,
    EditCaptionsPreviewRequest,
    EditCaptionsPreviewResponse,
    ReplaceCaptionsPreviewRequest,
    ReplaceCaptionsPreviewResponse,
    RestoreCaptionsPreviewRequest,
    RestoreCaptionsPreviewResponse,
)
from dataforge.modules.editing.operations.resize import preview_resize
from dataforge.modules.editing.wire import ResizePreviewRequest, ResizePreviewResponse

router = APIRouter()

FOLDER_QUERY = Query(..., description="Absolute path to the folder the job runs on")


@router.post("/automation/auto-caption/preview", response_model=AutoCaptionPreviewResponse)
def preview_auto_caption_job(
    path: str = FOLDER_QUERY,
    body: AutoCaptionPreviewRequest = AutoCaptionPreviewRequest(),
) -> AutoCaptionPreviewResponse:
    """POST, so a large selection fits in the body."""
    folder = resolve_folder(path)
    try:
        selected_paths = resolve_selected_media(folder, body.paths)
        preview = preview_auto_caption(
            folder,
            selected_paths=selected_paths,
            caption_format=body.caption_format,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return AutoCaptionPreviewResponse.model_validate(preview)


@router.post("/automation/replace-captions/preview", response_model=ReplaceCaptionsPreviewResponse)
def preview_replace_captions_job(
    path: str = FOLDER_QUERY,
    body: ReplaceCaptionsPreviewRequest = ReplaceCaptionsPreviewRequest(),
) -> ReplaceCaptionsPreviewResponse:
    """POST because a regex can be long."""
    folder = resolve_folder(path)

    try:
        selected_paths = resolve_selected_media(folder, body.paths)
        preview = preview_caption_replacements(
            folder,
            mode=body.mode,
            search=body.search,
            replacement=body.replacement,
            use_regex=body.use_regex,
            case_sensitive=body.case_sensitive,
            selected_paths=selected_paths,
        )
    except ValueError as exc:
        # An unusable edit is normal while typing, so it is a body field.
        return ReplaceCaptionsPreviewResponse(folder=str(folder), error=str(exc))

    return ReplaceCaptionsPreviewResponse.model_validate(preview)


@router.post("/automation/resize/preview", response_model=ResizePreviewResponse)
def preview_resize_job(
    path: str = FOLDER_QUERY, body: ResizePreviewRequest = ResizePreviewRequest()
) -> ResizePreviewResponse:
    """POST, so a large selection fits in the body."""
    folder = resolve_folder(path)
    try:
        selected_paths = resolve_selected_media(folder, body.paths)
        return ResizePreviewResponse(sources=preview_resize(folder, selected_paths))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/automation/restore-captions/preview", response_model=RestoreCaptionsPreviewResponse)
def preview_restore_captions_job(
    path: str = FOLDER_QUERY,
    body: RestoreCaptionsPreviewRequest = RestoreCaptionsPreviewRequest(),
) -> RestoreCaptionsPreviewResponse:
    """POST, so a large selection fits in the body."""
    folder = resolve_folder(path)
    try:
        selected_paths = resolve_selected_media(folder, body.paths)
        preview = preview_restore_captions(folder, selected_paths=selected_paths)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return RestoreCaptionsPreviewResponse.model_validate(preview)


@router.post("/automation/edit-captions/preview", response_model=EditCaptionsPreviewResponse)
def preview_edit_captions(
    path: str = FOLDER_QUERY,
    body: EditCaptionsPreviewRequest = EditCaptionsPreviewRequest(),
) -> EditCaptionsPreviewResponse:
    folder = resolve_folder(path)
    try:
        selected_paths = resolve_selected_media(folder, body.paths)
        return preview_caption_edits(
            folder,
            selected_paths=selected_paths,
            **body.model_dump(exclude={"paths"}),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
