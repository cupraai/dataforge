from fastapi import APIRouter, HTTPException, Query, Response

from dataforge.app.api._media_helpers import ErrorStatus, _http_error
from dataforge.app.api.resolve import resolve_editable_video
from dataforge.app.context import ContextDep
from dataforge.assets.edit_state import has_backup, original_path_for
from dataforge.assets.probe.video import probe_source
from dataforge.modules.editing.color.auto import suggest_video_adjust
from dataforge.modules.editing.video import (
    FFMPEG_MISSING_MESSAGE,
    VIDEO_EDIT_DIRECT_OPERATION_ID,
    VideoEditDirectRequest,
    is_identity_spec,
    read_edit_spec,
    revert_video_edit,
)
from dataforge.modules.editing.wire import (
    AutoAdjustResponse,
    VideoEditResponse,
    VideoEditSpec,
    VideoEditStateResponse,
)
from dataforge.platform.ffmpeg.run import FfmpegCancelled

router = APIRouter()

_RENDER_EDIT_ERRORS: dict[type[Exception], ErrorStatus] = {
    FfmpegCancelled: (409, "The edit was cancelled"),
    ValueError: 400,
}


@router.get("/media/video-edit", response_model=VideoEditStateResponse)
def read_video_edit(
    path: str = Query(..., description="Absolute path to a video file"),
) -> VideoEditStateResponse:
    media = resolve_editable_video(path)

    # Probe the original the editor plays: its rate is the trim grid.
    return VideoEditStateResponse(
        path=str(media),
        has_backup=has_backup(media),
        frame_rate=probe_source(original_path_for(media)).frame_rate,
        spec=read_edit_spec(media),
    )


@router.post("/media/video-edit", response_model=VideoEditResponse)
def edit_video(
    context: ContextDep,
    path: str = Query(..., description="Absolute path to a video file"),
    tab: str = Query("", description="Client tab id, so progress reaches the right stream"),
    body: VideoEditSpec = ...,
) -> VideoEditResponse:
    media = resolve_editable_video(path)

    if is_identity_spec(body):
        raise HTTPException(status_code=400, detail="This edit would not change the video")

    # Probe the file the render reads; an untrimmed retime has no end without it.
    probe = probe_source(original_path_for(media))
    request = VideoEditDirectRequest(
        spec=body,
        source_seconds=probe.seconds,
        frame_rate=probe.frame_rate,
        width=probe.size[0] if probe.size is not None else None,
        height=probe.size[1] if probe.size is not None else None,
    )

    try:
        result = context.engine.run_and_wait(
            VIDEO_EDIT_DIRECT_OPERATION_ID, media, request, tab=tab or None
        )
        if not isinstance(result.details, VideoEditResponse):
            raise FfmpegCancelled
        return result.details
    except (FfmpegCancelled, ValueError, RuntimeError, OSError) as exc:
        raise _http_error(exc, _RENDER_EDIT_ERRORS, missing_tool=FFMPEG_MISSING_MESSAGE) from exc


@router.post("/media/video-edit/auto", response_model=AutoAdjustResponse)
def auto_adjust_video(
    context: ContextDep,
    path: str = Query(..., description="Absolute path to a video file"),
    body: VideoEditSpec = ...,
) -> AutoAdjustResponse:
    """Read-only, so it takes no render slot."""
    source = original_path_for(resolve_editable_video(path))

    try:
        suggestion = suggest_video_adjust(
            source,
            body.masks,
            body.crop,
            start=body.trim_start,
            end=body.trim_end,
            duration=probe_source(source).seconds,
            pool=context.compute,
        )
        return AutoAdjustResponse(suggestion=suggestion)
    except (ValueError, OSError) as exc:
        raise _http_error(exc, _RENDER_EDIT_ERRORS) from exc


@router.post("/media/video-edit/cancel", status_code=204)
def cancel_video_edit(
    context: ContextDep,
    path: str = Query(..., description="Absolute path to a video file"),
) -> Response:
    """Silent when there is none; cancels both direct edits and job renders."""
    media = resolve_editable_video(path)
    context.engine.cancel_target(media, operation_id=VIDEO_EDIT_DIRECT_OPERATION_ID)
    context.claims.cancel(media, "render")

    return Response(status_code=204)


@router.post("/media/video-edit/revert", response_model=VideoEditResponse)
def revert_video(
    context: ContextDep,
    path: str = Query(..., description="Absolute path to a video file"),
) -> VideoEditResponse:
    media = resolve_editable_video(path)

    try:
        return revert_video_edit(media, changes=context.changes)
    except (ValueError, OSError) as exc:
        raise _http_error(exc, _RENDER_EDIT_ERRORS) from exc
