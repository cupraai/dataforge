from pathlib import Path

from fastapi import APIRouter, HTTPException, Query, Response

from dataforge.app.api._media_helpers import ErrorStatus, _edit_progress, _http_error
from dataforge.app.api.resolve import resolve_editable_video
from dataforge.assets.claims import cancel
from dataforge.assets.edit_state import has_backup, original_path_for
from dataforge.assets.probe.video import probe_source
from dataforge.modules.editing.color.auto import suggest_adjust, video_analysis_pixels
from dataforge.modules.editing.video import (
    FFMPEG_MISSING_MESSAGE,
    apply_video_edit,
    expected_output_seconds,
    is_identity_spec,
    read_edit_spec,
    revert_video_edit,
)
from dataforge.modules.editing.wire import (
    AutoAdjustResponse,
    VideoEditEvent,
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


def _video_edit_progress(media: Path, tab: str, duration: float | None):
    return _edit_progress(
        tab,
        lambda seconds: VideoEditEvent(
            path=str(media), seconds=seconds, duration=duration
        ).model_dump(),
    )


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
    path: str = Query(..., description="Absolute path to a video file"),
    tab: str = Query("", description="Client tab id, so progress reaches the right stream"),
    body: VideoEditSpec = ...,
) -> VideoEditResponse:
    media = resolve_editable_video(path)

    if is_identity_spec(body):
        raise HTTPException(status_code=400, detail="This edit would not change the video")

    # Probe the file the render reads; an untrimmed retime has no end without it.
    probe = probe_source(original_path_for(media))
    on_progress = _video_edit_progress(media, tab, expected_output_seconds(body, probe.seconds))

    try:
        return apply_video_edit(media, body, on_progress=on_progress, probe=probe)
    except (FfmpegCancelled, ValueError, RuntimeError, OSError) as exc:
        raise _http_error(exc, _RENDER_EDIT_ERRORS, missing_tool=FFMPEG_MISSING_MESSAGE) from exc


@router.post("/media/video-edit/auto", response_model=AutoAdjustResponse)
def auto_adjust_video(
    path: str = Query(..., description="Absolute path to a video file"),
    body: VideoEditSpec = ...,
) -> AutoAdjustResponse:
    """Read-only, so it takes no render slot."""
    source = original_path_for(resolve_editable_video(path))

    try:
        pixels = video_analysis_pixels(
            source,
            body.masks,
            body.crop,
            start=body.trim_start,
            end=body.trim_end,
            duration=probe_source(source).seconds,
        )
        return AutoAdjustResponse(suggestion=suggest_adjust(*pixels))
    except (ValueError, OSError) as exc:
        raise _http_error(exc, _RENDER_EDIT_ERRORS) from exc


@router.post("/media/video-edit/cancel", status_code=204)
def cancel_video_edit(
    path: str = Query(..., description="Absolute path to a video file"),
) -> Response:
    """Silent when there is none."""
    cancel(resolve_editable_video(path), "render")

    return Response(status_code=204)


@router.post("/media/video-edit/revert", response_model=VideoEditResponse)
def revert_video(
    path: str = Query(..., description="Absolute path to a video file"),
) -> VideoEditResponse:
    media = resolve_editable_video(path)

    try:
        return revert_video_edit(media)
    except (ValueError, OSError) as exc:
        raise _http_error(exc, _RENDER_EDIT_ERRORS) from exc
