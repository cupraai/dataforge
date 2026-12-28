from fastapi import APIRouter, HTTPException, Query, Response

from dataforge.app.api._media_helpers import (
    _OPTIONAL_DESCRIPTION,
    ErrorStatus,
    _cache_control,
    _gone,
    _http_error,
    _served_file,
)
from dataforge.app.api.resolve import (
    resolve_animated_file,
    resolve_frame_counted_file,
    resolve_media_file,
    resolve_optional_animated_file,
    resolve_optional_media_file,
)
from dataforge.app.context import ContextDep
from dataforge.app.file_response import MediaFileResponse
from dataforge.assets.media_cache import ThumbnailError, ThumbnailUnavailableError
from dataforge.assets.probe.animation_frames import (
    AnimationFrameError,
    AnimationFrameUnavailableError,
    animation_frame_count,
    extract_animation_frame,
)
from dataforge.assets.thumbnails import (
    DEFAULT_THUMBNAIL_WIDTH,
    MAX_THUMBNAIL_WIDTH,
    MIN_THUMBNAIL_WIDTH,
)
from dataforge.assets.wire import AnimationInfoResponse
from dataforge.engine.manager import job_manager
from dataforge.modules.editing.animation_to_mp4 import (
    ANIMATION_TO_MP4_DIRECT_OPERATION_ID,
    AnimationToMp4DirectRequest,
    mp4_target_for,
    read_animation_to_mp4_state,
)
from dataforge.modules.editing.animation_to_mp4 import (
    FFMPEG_MISSING_MESSAGE as ANIMATION_TO_MP4_FFMPEG_MISSING_MESSAGE,
)
from dataforge.modules.editing.wire import AnimationToMp4Response, AnimationToMp4StateResponse
from dataforge.platform.ffmpeg.run import FfmpegCancelled

router = APIRouter()

_ANIMATION_PATH_DESCRIPTION = "Absolute path to a GIF or animated WebP file"

_ANIMATION_TO_MP4_ERRORS: dict[type[Exception], ErrorStatus] = {
    FfmpegCancelled: (409, "The conversion was cancelled"),
}


@router.get("/animation-info", response_model=AnimationInfoResponse)
def serve_animation_info(
    path: str = Query(..., description="Absolute path to a GIF or WebP file"),
) -> AnimationInfoResponse:
    """A still WebP answers 1."""
    file_path = resolve_frame_counted_file(path)

    frame_count = animation_frame_count(file_path)
    if frame_count is None:
        raise HTTPException(status_code=400, detail="Failed to read the animation")

    return AnimationInfoResponse(frame_count=frame_count)


@router.get("/animation-frame")
def serve_animation_frame(
    path: str = Query(..., description=_ANIMATION_PATH_DESCRIPTION),
    frame: int = Query(0, ge=0, description="Zero-based frame index"),
    v: str | None = Query(
        None,
        description="Client cache-busting token derived from file metadata",
    ),
    optional: bool = Query(False, description=_OPTIONAL_DESCRIPTION),
) -> Response:
    """Not written to the thumbnail cache."""
    file_path = _served_file(path, optional, resolve_animated_file, resolve_optional_animated_file)
    if file_path is None:
        return _gone()

    try:
        data = extract_animation_frame(file_path, frame)
    except AnimationFrameUnavailableError as exc:
        if optional:
            return _gone()
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except AnimationFrameError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"Failed to extract the frame: {exc}") from exc

    return Response(
        content=data, media_type="image/jpeg", headers={"Cache-Control": _cache_control(v)}
    )


@router.get("/media/animation-to-mp4", response_model=AnimationToMp4StateResponse)
def read_animation_to_mp4(
    path: str = Query(..., description=_ANIMATION_PATH_DESCRIPTION),
) -> AnimationToMp4StateResponse:
    return read_animation_to_mp4_state(resolve_animated_file(path))


@router.post("/media/animation-to-mp4", response_model=AnimationToMp4Response)
def convert_animation(
    path: str = Query(..., description=_ANIMATION_PATH_DESCRIPTION),
    overwrite: bool = Query(False, description="Replace an MP4 that already holds the name"),
) -> AnimationToMp4Response:
    """At the fixed conversion frame rate."""
    media = resolve_animated_file(path)
    target = mp4_target_for(media)

    if not overwrite and target.exists():
        raise HTTPException(status_code=409, detail=f"{target.name} already exists in this folder")

    try:
        result = job_manager.run_and_wait(
            ANIMATION_TO_MP4_DIRECT_OPERATION_ID,
            media,
            AnimationToMp4DirectRequest(overwrite=overwrite),
        )
        if not isinstance(result.details, AnimationToMp4Response):
            raise FfmpegCancelled
        return result.details
    except (FfmpegCancelled, RuntimeError, OSError) as exc:
        raise _http_error(
            exc, _ANIMATION_TO_MP4_ERRORS, missing_tool=ANIMATION_TO_MP4_FFMPEG_MISSING_MESSAGE
        ) from exc


@router.get("/thumbnail")
def serve_thumbnail(
    context: ContextDep,
    path: str = Query(..., description="Absolute path to image or video file"),
    w: int = Query(
        DEFAULT_THUMBNAIL_WIDTH,
        ge=MIN_THUMBNAIL_WIDTH,
        le=MAX_THUMBNAIL_WIDTH,
        description="Maximum thumbnail width in pixels",
    ),
    optional: bool = Query(False, description=_OPTIONAL_DESCRIPTION),
) -> Response:
    """The cache key changes with the source file."""
    file_path = _served_file(path, optional, resolve_media_file, resolve_optional_media_file)
    if file_path is None:
        return _gone()

    try:
        thumbnail_path = context.thumbnails.get_or_create_thumbnail(file_path, w)
    except ThumbnailUnavailableError as exc:
        # The caller opted out of being told loudly.
        if optional:
            return _gone()
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ThumbnailError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except OSError as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to generate thumbnail: {exc}",
        ) from exc

    context.colors.remember_thumbnail_color(file_path, thumbnail_path)
    # Cache pruning deletes these files mid-stream.
    return MediaFileResponse(
        thumbnail_path,
        media_type="image/webp",
        headers={"Cache-Control": "public, max-age=31536000, immutable"},
    )
