import logging
import re
from collections.abc import Callable, Mapping
from dataclasses import asdict
from functools import partial
from pathlib import Path
from time import monotonic

from fastapi import APIRouter, HTTPException, Query, Response

from dataforge.app.api.resolve import (
    resolve_animated_file,
    resolve_candidate_media,
    resolve_candidate_source,
    resolve_editable_audio,
    resolve_editable_image,
    resolve_editable_video,
    resolve_folder,
    resolve_frame_counted_file,
    resolve_image_file,
    resolve_media_file,
    resolve_model_file,
    resolve_optional_animated_file,
    resolve_optional_media_file,
    resolve_sounding_file,
)
from dataforge.app.file_response import MediaFileResponse
from dataforge.assets.claims import MediaBusyError, cancel
from dataforge.assets.constants import (
    AUDIO_EXTENSIONS,
    DISPLAY_RENDITION_EXTENSIONS,
    GALLERY_EXTENSIONS,
    MEDIA_MIME_TYPES,
)
from dataforge.assets.delete import (
    MediaReappearedError,
    delete_leftovers,
    delete_media_with_sidecars,
    restore_media_with_sidecars,
)
from dataforge.assets.edit_state import has_backup, original_path_for
from dataforge.assets.folders import MediaPreviewError, open_file_in_default_viewer
from dataforge.assets.media_cache import ThumbnailError, ThumbnailUnavailableError
from dataforge.assets.probe.animation_frames import (
    AnimationFrameError,
    AnimationFrameUnavailableError,
    animation_frame_count,
    extract_animation_frame,
)
from dataforge.assets.probe.audio_info import audio_duration, is_adts
from dataforge.assets.probe.video import probe_source
from dataforge.assets.rename import rename_media_file
from dataforge.assets.stars import starred_us_from_text
from dataforge.assets.thumbnails import (
    DEFAULT_THUMBNAIL_WIDTH,
    MAX_THUMBNAIL_WIDTH,
    MIN_THUMBNAIL_WIDTH,
    get_or_create_display_image,
    get_or_create_thumbnail,
)
from dataforge.assets.transfer import TransferMode, preview_media_transfer, transfer_media_batch
from dataforge.assets.wire import (
    AnimationInfoResponse,
    MediaCleanupRequest,
    MediaDeleteResponse,
    MediaOpenResponse,
    MediaRestoreRequest,
    MediaRestoreResponse,
    MediaTransferPreviewRequest,
    MediaTransferPreviewResponse,
    MediaTransferRequest,
    MediaTransferResponse,
    RenameResponse,
)
from dataforge.library.colors import remember_thumbnail_color
from dataforge.modules.editing.animation_to_mp4 import (
    FFMPEG_MISSING_MESSAGE as ANIMATION_TO_MP4_FFMPEG_MISSING_MESSAGE,
)
from dataforge.modules.editing.animation_to_mp4 import (
    convert_animation_to_mp4,
    mp4_target_for,
    read_animation_to_mp4_state,
)
from dataforge.modules.editing.audio import FFMPEG_MISSING_MESSAGE as AUDIO_FFMPEG_MISSING_MESSAGE
from dataforge.modules.editing.audio import (
    apply_audio_edit,
    measure_loudness,
    read_audio_edit_spec,
    revert_audio_edit,
)
from dataforge.modules.editing.audio import expected_output_seconds as expected_audio_seconds
from dataforge.modules.editing.audio import is_identity_spec as is_identity_audio_spec
from dataforge.modules.editing.audio_effects import (
    ADTS_PLAYBACK_SUFFIX,
    adts_playback_copy,
    audio_proxy,
    needs_proxy,
    probe_audio,
)
from dataforge.modules.editing.color.auto import (
    image_analysis_pixels,
    suggest_adjust,
    video_analysis_pixels,
)
from dataforge.modules.editing.constants import AUDIO_PITCH_MAX_SEMITONES, MAX_IMAGE_FILLS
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
from dataforge.modules.editing.image import (
    apply_image_edit,
    read_image_edit_spec,
    revert_image_edit,
)
from dataforge.modules.editing.image import is_identity_spec as is_identity_image_spec
from dataforge.modules.editing.video import (
    FFMPEG_MISSING_MESSAGE,
    apply_video_edit,
    expected_output_seconds,
    is_identity_spec,
    read_edit_spec,
    revert_video_edit,
)
from dataforge.modules.editing.wire import (
    AnimationToMp4Response,
    AnimationToMp4StateResponse,
    AudioEditEvent,
    AudioEditResponse,
    AudioEditSpec,
    AudioEditStateResponse,
    AudioLoudnessResponse,
    AutoAdjustResponse,
    FillPresetsResponse,
    ImageEditResponse,
    ImageEditSpec,
    ImageEditStateResponse,
    ImageFillOperationResponse,
    ImageFillRequest,
    VideoEditEvent,
    VideoEditResponse,
    VideoEditSpec,
    VideoEditStateResponse,
)
from dataforge.modules.generation.candidates import (
    NoCandidateError,
    accept_candidate,
    describe_candidate_state,
    reject_candidate,
)
from dataforge.modules.generation.wire import (
    ComfyCandidateBatchRequest,
    ComfyCandidateBatchResponse,
    ComfyCandidateFailure,
    ComfyCandidateResponse,
    ComfyCandidateStateResponse,
)
from dataforge.modules.models.header import model_info
from dataforge.modules.models.wire import ModelInfoResponse
from dataforge.platform import events
from dataforge.platform.comfy.client import COMFY_REQUEST_TIMEOUT_SECONDS, open_comfy_client
from dataforge.platform.comfy.workflows import ComfyWorkflowError
from dataforge.platform.ffmpeg.binary import ffmpeg_path
from dataforge.platform.ffmpeg.run import FfmpegCancelled
from dataforge.platform.files.paths import normalize_user_path
from dataforge.platform.imaging.io import (
    AnimatedImageError,
    ImageReadError,
    load_image_for_edit,
    refuse_animated_webp,
)

logger = logging.getLogger(__name__)

router = APIRouter()

_ORIGINAL_DESCRIPTION = (
    "Serve the untouched original kept beside an edited file, so the editor can work "
    "against the source its spec is expressed in rather than the last render"
)

_OPTIONAL_DESCRIPTION = (
    "Treat a file that is gone as normal: answer 204 rather than 404, "
    "so the browser does not log the failed load"
)


def _gone() -> Response:
    """A 404 on `<img>` cannot be silenced, so this is a 204."""
    return Response(status_code=204, headers={"Cache-Control": "no-store"})


def _served_file(
    path: str,
    optional: bool,
    required: Callable[[str], Path],
    when_present: Callable[[str], Path | None],
) -> Path | None:
    """``None`` when an ``optional`` request finds it gone."""
    return when_present(path) if optional else required(path)


def _cache_control(version: str | None) -> str:
    """Unversioned URLs revalidate, or browsers keep old bytes."""
    return "public, max-age=31536000, immutable" if version else "no-cache, must-revalidate"


ErrorStatus = int | tuple[int, str]


def _http_error(
    exc: Exception,
    statuses: Mapping[type[Exception], ErrorStatus],
    *,
    missing_tool: str | None = None,
) -> HTTPException:
    """``missing_tool`` is the RuntimeError text that means 503."""
    if missing_tool is not None and isinstance(exc, RuntimeError) and str(exc) == missing_tool:
        return HTTPException(status_code=503, detail=str(exc))
    for kind, status in statuses.items():
        if isinstance(exc, kind):
            code, detail = status if isinstance(status, tuple) else (status, str(exc))
            return HTTPException(status_code=code, detail=detail)
    return HTTPException(status_code=500, detail=str(exc))


_ANIMATION_TO_MP4_ERRORS: dict[type[Exception], ErrorStatus] = {
    FfmpegCancelled: (409, "The conversion was cancelled"),
}
_RENDER_EDIT_ERRORS: dict[type[Exception], ErrorStatus] = {
    FfmpegCancelled: (409, "The edit was cancelled"),
    ValueError: 400,
}
_IMAGE_EDIT_ERRORS: dict[type[Exception], ErrorStatus] = {ValueError: 400}
_IMAGE_FILL_ERRORS: dict[type[Exception], ErrorStatus] = {
    AnimatedImageError: 400,
    FillMaskError: 400,
    ImageReadError: 400,
    ComfyWorkflowError: 503,
}
_CANDIDATE_ERRORS: dict[type[Exception], ErrorStatus] = {
    NoCandidateError: 404,
    ValueError: 409,
}


@router.get("/media")
def serve_media(
    path: str = Query(..., description="Absolute path to image or video file"),
    v: str | None = Query(
        None,
        description="Client cache-busting token derived from file metadata",
    ),
    optional: bool = Query(False, description=_OPTIONAL_DESCRIPTION),
    original: bool = Query(False, description=_ORIGINAL_DESCRIPTION),
) -> Response:
    file_path = _served_file(path, optional, resolve_media_file, resolve_optional_media_file)
    if file_path is None:
        return _gone()

    if file_path.suffix.lower() in DISPLAY_RENDITION_EXTENSIONS:
        try:
            rendition = get_or_create_display_image(file_path)
        except ThumbnailError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except OSError as exc:
            raise HTTPException(status_code=500, detail=f"Failed to read image: {exc}") from exc
        # Cache pruning deletes these files mid-stream.
        return MediaFileResponse(
            rendition, media_type="image/webp", headers={"Cache-Control": _cache_control(v)}
        )

    # The backup suffix is deliberately non-media.
    served_path = original_path_for(file_path) if original else file_path
    media_type = MEDIA_MIME_TYPES.get(file_path.suffix.lower())

    playback = _adts_playback(served_path) if file_path.suffix.lower() in AUDIO_EXTENSIONS else None
    if playback is not None:
        served_path, media_type = playback, MEDIA_MIME_TYPES[ADTS_PLAYBACK_SUFFIX]

    # Windows cannot lock deletes on a share-delete handle.
    return MediaFileResponse(
        served_path, media_type=media_type, headers={"Cache-Control": _cache_control(v)}
    )


def _adts_playback(source: Path) -> Path | None:
    """An MP4 copy of raw AAC for the browser; ``None`` serves the file itself."""
    try:
        if not is_adts(source):
            return None
    except OSError:
        return None
    executable = ffmpeg_path()
    if not executable:
        return None
    try:
        return adts_playback_copy(executable, source)
    except OSError, RuntimeError:
        logger.warning("Serving %s as raw ADTS: the MP4 copy failed", source, exc_info=True)
        return None


@router.get("/media/model-info", response_model=ModelInfoResponse)
def read_model_info(
    path: str = Query(..., description="Absolute path to a .safetensors file"),
) -> ModelInfoResponse:
    file_path = resolve_model_file(path)
    try:
        stat = file_path.stat()
    except OSError as error:
        raise HTTPException(status_code=404, detail="Media file not found") from error
    info = model_info(file_path, stat.st_mtime_ns, stat.st_size)
    if info is None:
        raise HTTPException(status_code=422, detail="Could not read this file's header")
    return ModelInfoResponse(path=str(file_path), **asdict(info))


@router.post("/media/open", response_model=MediaOpenResponse)
def open_media_in_viewer(
    path: str = Query(..., description="Absolute path to image file"),
) -> MediaOpenResponse:
    file_path = resolve_image_file(path)

    try:
        open_file_in_default_viewer(file_path)
    except MediaPreviewError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    return MediaOpenResponse(path=str(file_path))


@router.delete("/media", response_model=MediaDeleteResponse)
def delete_media(
    path: str = Query(..., description="Absolute path to image or video file"),
) -> MediaDeleteResponse:
    file_path = resolve_media_file(path)

    try:
        result = delete_media_with_sidecars(file_path)
    except OSError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    return MediaDeleteResponse.model_validate(result)


def _deleted_media_path(path: str) -> Path:
    """Resolves the folder only: the file itself may be gone."""
    requested = Path(path)
    media = resolve_folder(str(requested.parent)) / requested.name
    if media.suffix.lower() not in GALLERY_EXTENSIONS:
        raise HTTPException(status_code=400, detail="Not a supported media file")
    return media


@router.post("/media/cleanup", response_model=MediaDeleteResponse)
def clean_up_after_delete(body: MediaCleanupRequest) -> MediaDeleteResponse:
    """Such as a caption another program held."""
    media = _deleted_media_path(body.path)
    try:
        files = [normalize_user_path(raw) for raw in body.files]
        return MediaDeleteResponse.model_validate(delete_leftovers(media, files))
    except MediaReappearedError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/media/restore", response_model=MediaRestoreResponse)
def restore_deleted_media(body: MediaRestoreRequest) -> MediaRestoreResponse:
    """Restore a deleted file and its own sidecars from the Recycle Bin."""
    media = _deleted_media_path(body.path)
    try:
        files = [normalize_user_path(raw) for raw in body.files]
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    try:
        starred_us = None if body.starred_at is None else starred_us_from_text(body.starred_at)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid starred_at time") from exc
    return MediaRestoreResponse.model_validate(
        restore_media_with_sidecars(media, files, starred_us)
    )


@router.post("/media/rename", response_model=RenameResponse)
def rename_media(
    path: str = Query(..., description="Absolute path to image, video or audio file"),
    name: str = Query(..., description="New file name without its extension"),
) -> RenameResponse:
    return RenameResponse.model_validate(rename_media_file(resolve_media_file(path), name))


def _resolve_transfer_sources(paths: list[str]) -> tuple[list[Path], list[dict[str, str]]]:
    source_paths: list[Path] = []
    missing: list[dict[str, str]] = []

    for path in paths:
        resolved = resolve_optional_media_file(path)
        if resolved is None:
            missing.append({"path": path, "detail": "Media file not found"})
            continue
        source_paths.append(resolved)

    return source_paths, missing


def _transfer(
    destination: str,
    paths: list[str],
    *,
    mode: TransferMode,
    overwrite: bool,
) -> MediaTransferResponse:
    folder = resolve_folder(destination)

    if not paths:
        raise HTTPException(status_code=400, detail="No files were provided")

    source_paths, missing = _resolve_transfer_sources(paths)
    result = transfer_media_batch(folder, source_paths, mode=mode, overwrite=overwrite)
    result["failed"] = [*result["failed"], *missing]
    return MediaTransferResponse.model_validate(result)


@router.post("/media/move/preview", response_model=MediaTransferPreviewResponse)
@router.post("/media/copy/preview", response_model=MediaTransferPreviewResponse)
def preview_transfer_media(
    destination: str = Query(..., description="Absolute path to destination folder"),
    body: MediaTransferPreviewRequest = ...,
) -> MediaTransferPreviewResponse:
    """Move and copy collide on the same names."""
    source_paths, _missing = _resolve_transfer_sources(body.paths)
    return MediaTransferPreviewResponse.model_validate(
        preview_media_transfer(resolve_folder(destination), source_paths)
    )


_DESTINATION_QUERY = Query(..., description="Absolute path to destination folder")
_OVERWRITE_QUERY = Query(
    False, description="Replace files that already exist in the destination folder"
)


@router.post("/media/move", response_model=MediaTransferResponse)
def move_media(
    destination: str = _DESTINATION_QUERY,
    overwrite: bool = _OVERWRITE_QUERY,
    body: MediaTransferRequest = ...,
) -> MediaTransferResponse:
    return _transfer(destination, body.paths, mode="move", overwrite=overwrite)


@router.post("/media/copy", response_model=MediaTransferResponse)
def copy_media(
    destination: str = _DESTINATION_QUERY,
    overwrite: bool = _OVERWRITE_QUERY,
    body: MediaTransferRequest = ...,
) -> MediaTransferResponse:
    return _transfer(destination, body.paths, mode="copy", overwrite=overwrite)


_ANIMATION_PATH_DESCRIPTION = "Absolute path to a GIF or animated WebP file"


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
        return convert_animation_to_mp4(media)
    except (FfmpegCancelled, RuntimeError, OSError) as exc:
        raise _http_error(
            exc, _ANIMATION_TO_MP4_ERRORS, missing_tool=ANIMATION_TO_MP4_FFMPEG_MISSING_MESSAGE
        ) from exc


@router.get("/thumbnail")
def serve_thumbnail(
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
        thumbnail_path = get_or_create_thumbnail(file_path, w)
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

    remember_thumbnail_color(file_path, thumbnail_path)
    # Cache pruning deletes these files mid-stream.
    return MediaFileResponse(
        thumbnail_path,
        media_type="image/webp",
        headers={"Cache-Control": "public, max-age=31536000, immutable"},
    )


EDIT_EVENT_MIN_INTERVAL_SECONDS = 0.25


def _edit_progress(tab: str, event: Callable[[float], dict[str, object]]):
    """Throttled, addressed to the asking tab."""
    if not tab:
        return None

    last_published = 0.0

    def publish(seconds: float) -> None:
        nonlocal last_published
        now = monotonic()
        if now - last_published < EDIT_EVENT_MIN_INTERVAL_SECONDS:
            return

        last_published = now
        events.publish_to_tabs([tab], event(seconds))

    return publish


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


@router.get("/media/audio-edit", response_model=AudioEditStateResponse)
def read_audio_edit(
    path: str = Query(..., description="Absolute path to an audio file"),
) -> AudioEditStateResponse:
    media = resolve_editable_audio(path)

    # The editor plays the original; trims are measured against it.
    try:
        duration = audio_duration(original_path_for(media))
    except OSError:
        duration = None
    return AudioEditStateResponse(
        path=str(media),
        has_backup=has_backup(media),
        duration=duration,
        spec=read_audio_edit_spec(media),
    )


@router.post("/media/audio-edit", response_model=AudioEditResponse)
def edit_audio(
    path: str = Query(..., description="Absolute path to an audio file"),
    tab: str = Query("", description="Client tab id, so progress reaches the right stream"),
    body: AudioEditSpec = ...,
) -> AudioEditResponse:
    media = resolve_editable_audio(path)

    if is_identity_audio_spec(body):
        raise HTTPException(status_code=400, detail="This edit would not change the sound")

    executable = ffmpeg_path()
    if not executable:
        raise HTTPException(status_code=503, detail=AUDIO_FFMPEG_MISSING_MESSAGE)
    probe = probe_audio(executable, original_path_for(media))
    duration = expected_audio_seconds(body, probe.duration)
    on_progress = _edit_progress(
        tab,
        lambda seconds: AudioEditEvent(
            path=str(media), seconds=seconds, duration=duration
        ).model_dump(),
    )

    try:
        return apply_audio_edit(media, body, ffmpeg=executable, on_progress=on_progress)
    except (FfmpegCancelled, ValueError, RuntimeError, OSError) as exc:
        raise _http_error(
            exc, _RENDER_EDIT_ERRORS, missing_tool=AUDIO_FFMPEG_MISSING_MESSAGE
        ) from exc


@router.post("/media/audio-edit/loudness", response_model=AudioLoudnessResponse)
def measure_audio_loudness(
    path: str = Query(..., description="Absolute path to an audio file"),
    body: AudioEditSpec = ...,
) -> AudioLoudnessResponse:
    """Before the level stage, so the preview's normalize matches the render."""
    source = original_path_for(resolve_editable_audio(path))

    try:
        return AudioLoudnessResponse(integrated_lufs=measure_loudness(source, body))
    except (ThumbnailError, ValueError, RuntimeError, OSError) as exc:
        raise _http_error(
            exc, _RENDER_EDIT_ERRORS, missing_tool=AUDIO_FFMPEG_MISSING_MESSAGE
        ) from exc


@router.post("/media/audio-edit/cancel", status_code=204)
def cancel_audio_edit(
    path: str = Query(..., description="Absolute path to an audio file"),
) -> Response:
    """Silent when there is none."""
    cancel(resolve_editable_audio(path), "render")

    return Response(status_code=204)


@router.post("/media/audio-edit/revert", response_model=AudioEditResponse)
def revert_audio(
    path: str = Query(..., description="Absolute path to an audio file"),
) -> AudioEditResponse:
    media = resolve_editable_audio(path)

    try:
        return revert_audio_edit(media)
    except (ValueError, OSError) as exc:
        raise _http_error(exc, _RENDER_EDIT_ERRORS) from exc


def _audio_proxy_file(path: str, original: bool, noise_reduction: float, pitch: int) -> Path:
    media = resolve_sounding_file(path)
    if not needs_proxy(noise_reduction, pitch):
        raise HTTPException(status_code=400, detail="This sound needs no proxy")
    executable = ffmpeg_path()
    if not executable:
        raise HTTPException(status_code=503, detail=AUDIO_FFMPEG_MISSING_MESSAGE)
    source = original_path_for(media) if original else media
    try:
        return audio_proxy(executable, source, noise_reduction=noise_reduction, pitch=pitch)
    except (ThumbnailError, FfmpegCancelled, ValueError, RuntimeError, OSError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


_PROXY_PATH_QUERY = Query(..., description="Absolute path to an audio or video file")
_PROXY_NOISE_QUERY = Query(0.0, ge=0.0, le=1.0, description="Noise reduction strength, 0 to 1")
_PROXY_PITCH_QUERY = Query(
    0,
    ge=-AUDIO_PITCH_MAX_SEMITONES,
    le=AUDIO_PITCH_MAX_SEMITONES,
    description="Pitch move in semitones",
)
_PROXY_ORIGINAL_QUERY = Query(False, description=_ORIGINAL_DESCRIPTION)


@router.get("/media/audio-proxy")
def serve_audio_proxy(
    path: str = _PROXY_PATH_QUERY,
    noise_reduction: float = _PROXY_NOISE_QUERY,
    pitch: int = _PROXY_PITCH_QUERY,
    original: bool = _PROXY_ORIGINAL_QUERY,
    v: str | None = Query(None, description="Client cache-busting token"),
) -> Response:
    proxy = _audio_proxy_file(path, original, noise_reduction, pitch)
    # Cache pruning deletes these files mid-stream.
    return MediaFileResponse(
        proxy, media_type="audio/flac", headers={"Cache-Control": _cache_control(v)}
    )


@router.post("/media/audio-proxy", status_code=204)
def prepare_audio_proxy(
    path: str = _PROXY_PATH_QUERY,
    noise_reduction: float = _PROXY_NOISE_QUERY,
    pitch: int = _PROXY_PITCH_QUERY,
    original: bool = _PROXY_ORIGINAL_QUERY,
) -> Response:
    """So the preview switches without a stall."""
    _audio_proxy_file(path, original, noise_reduction, pitch)
    return Response(status_code=204)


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
    path: str = Query(..., description="Absolute path to an image file"),
    body: ImageEditSpec = ...,
) -> ImageEditResponse:
    media = resolve_editable_image(path)

    if is_identity_image_spec(body):
        raise HTTPException(status_code=400, detail="This edit would not change the image")

    try:
        return apply_image_edit(media, body)
    except (ValueError, ImageReadError, OSError) as exc:
        raise _http_error(exc, _IMAGE_EDIT_ERRORS) from exc


@router.post("/media/image-edit/auto", response_model=AutoAdjustResponse)
def auto_adjust_image(
    path: str = Query(..., description="Absolute path to an image file"),
    body: ImageEditSpec = ...,
) -> AutoAdjustResponse:
    """Read-only, so it takes no render slot."""
    source = original_path_for(resolve_editable_image(path))

    try:
        pixels = image_analysis_pixels(source, body.masks, body.crop)
        return AutoAdjustResponse(suggestion=suggest_adjust(*pixels))
    except (ValueError, ImageReadError, OSError) as exc:
        raise _http_error(exc, _IMAGE_EDIT_ERRORS) from exc


@router.post("/media/image-edit/revert", response_model=ImageEditResponse)
def revert_image(
    path: str = Query(..., description="Absolute path to an image file"),
) -> ImageEditResponse:
    media = resolve_editable_image(path)

    try:
        return revert_image_edit(media)
    except (ValueError, OSError) as exc:
        raise _http_error(exc, _IMAGE_EDIT_ERRORS) from exc


_FILL_ID = re.compile(r"^[0-9a-f]{32}$")

_FILL_OPERATION_ID = Query(..., description="The id the start request returned")


def _fill_operation_gone() -> HTTPException:
    return HTTPException(
        status_code=404,
        detail="This generation is no longer known; the server may have restarted.",
    )


@router.get("/media/image-fill/presets", response_model=FillPresetsResponse)
def read_fill_presets() -> FillPresetsResponse:
    """Whether Fast and Quality can run on ComfyUI, and what each lacks."""
    with open_comfy_client(COMFY_REQUEST_TIMEOUT_SECONDS) as client:
        return FillPresetsResponse(presets=describe_fill_presets(client))


@router.post("/media/image-fill", response_model=ImageFillOperationResponse)
def start_image_fill(
    path: str = Query(..., description="Absolute path to an image file"),
    body: ImageFillRequest = ...,
) -> ImageFillOperationResponse:
    """Poll the operation for its result."""
    media = resolve_editable_image(path)

    try:
        # Refused before a generation runs; keeping its result would be refused anyway.
        refuse_animated_webp(original_path_for(media))
        return start_fill(media, body).describe()
    except (AnimatedImageError, FillMaskError, ImageReadError, ComfyWorkflowError, OSError) as exc:
        raise _http_error(exc, _IMAGE_FILL_ERRORS) from exc


@router.get("/media/image-fill/operation", response_model=ImageFillOperationResponse)
def read_image_fill(id: str = _FILL_OPERATION_ID) -> ImageFillOperationResponse:
    operation = get_fill_operation(id)
    if operation is None:
        raise _fill_operation_gone()
    return operation.describe()


@router.post("/media/image-fill/operation/cancel", response_model=ImageFillOperationResponse)
def cancel_image_fill(id: str = _FILL_OPERATION_ID) -> ImageFillOperationResponse:
    """Only its own ComfyUI prompt is touched."""
    operation = cancel_fill_operation(id)
    if operation is None:
        raise _fill_operation_gone()
    return operation.describe()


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


# Keyed by the source path, never the staging path.
_CANDIDATE_PATH = Query(..., description="Absolute path to the dataset file, not its candidate")

_DISCARD_EDIT = Query(
    False, description="Recycle the file's edit backup and spec so the candidate becomes the base"
)

_KEEP_METADATA = Query(
    False, description="Give the published file the original's metadata instead of ComfyUI's"
)


@router.get("/media/comfy-candidate", response_model=ComfyCandidateStateResponse)
def read_comfy_candidate(path: str = _CANDIDATE_PATH) -> ComfyCandidateStateResponse:
    return describe_candidate_state(resolve_candidate_media(path))


@router.post("/media/comfy-candidate/accept", response_model=ComfyCandidateResponse)
def accept_comfy_candidate(
    path: str = _CANDIDATE_PATH,
    discard_edit: bool = _DISCARD_EDIT,
    keep_metadata: bool = _KEEP_METADATA,
) -> ComfyCandidateResponse:
    media = resolve_candidate_media(path)

    try:
        return accept_candidate(media, discard_edit=discard_edit, keep_metadata=keep_metadata)
    except (NoCandidateError, ValueError, OSError) as exc:
        raise _http_error(exc, _CANDIDATE_ERRORS) from exc


@router.post("/media/comfy-candidate/reject", response_model=ComfyCandidateResponse)
def reject_comfy_candidate(path: str = _CANDIDATE_PATH) -> ComfyCandidateResponse:
    media = resolve_candidate_source(path)

    try:
        return reject_candidate(media)
    except (NoCandidateError, ValueError, OSError) as exc:
        raise _http_error(exc, _CANDIDATE_ERRORS) from exc


def _settle_candidates(
    paths: list[str],
    resolve: Callable[[str], Path],
    settle: Callable[[Path], ComfyCandidateResponse],
) -> ComfyCandidateBatchResponse:
    settled: list[str] = []
    skipped: list[str] = []
    failed: list[ComfyCandidateFailure] = []

    for raw in paths:
        try:
            media = resolve(raw)
        except HTTPException as exc:
            failed.append(ComfyCandidateFailure(path=raw, detail=str(exc.detail)))
            continue

        try:
            settle(media)
            settled.append(str(media))
        except NoCandidateError:
            skipped.append(str(media))
        except (MediaBusyError, ValueError, OSError) as exc:
            failed.append(ComfyCandidateFailure(path=str(media), detail=str(exc)))

    return ComfyCandidateBatchResponse(settled=settled, skipped=skipped, failed=failed)


@router.post("/media/comfy-candidates/accept", response_model=ComfyCandidateBatchResponse)
def accept_comfy_candidates(body: ComfyCandidateBatchRequest) -> ComfyCandidateBatchResponse:
    """Discards unreverted edits."""
    return _settle_candidates(
        body.paths,
        resolve_candidate_media,
        partial(accept_candidate, discard_edit=True, keep_metadata=body.keep_metadata),
    )


@router.post("/media/comfy-candidates/reject", response_model=ComfyCandidateBatchResponse)
def reject_comfy_candidates(body: ComfyCandidateBatchRequest) -> ComfyCandidateBatchResponse:
    return _settle_candidates(body.paths, resolve_candidate_source, reject_candidate)
