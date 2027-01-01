from pathlib import Path

from fastapi import APIRouter, HTTPException, Query, Response

from dataforge.app.api._media_helpers import (
    _ORIGINAL_DESCRIPTION,
    ErrorStatus,
    _cache_control,
    _http_error,
)
from dataforge.app.api.resolve import resolve_editable_audio, resolve_sounding_file
from dataforge.app.context import ContextDep
from dataforge.app.file_response import MediaFileResponse
from dataforge.assets.constants import ISOBMFF_EXTENSIONS
from dataforge.assets.edit_state import has_backup, original_path_for
from dataforge.assets.media_cache import ThumbnailError
from dataforge.assets.probe.audio_info import audio_duration
from dataforge.assets.probe.dimensions import media_info
from dataforge.modules.editing.audio import (
    AUDIO_EDIT_DIRECT_OPERATION_ID,
    AudioEditDirectRequest,
    measure_loudness,
    read_audio_edit_spec,
    revert_audio_edit,
)
from dataforge.modules.editing.audio import FFMPEG_MISSING_MESSAGE as AUDIO_FFMPEG_MISSING_MESSAGE
from dataforge.modules.editing.audio import is_identity_spec as is_identity_audio_spec
from dataforge.modules.editing.audio_effects import audio_proxy, needs_proxy, probe_audio
from dataforge.modules.editing.constants import AUDIO_PITCH_MAX_SEMITONES
from dataforge.modules.editing.wire import (
    AudioEditResponse,
    AudioEditSpec,
    AudioEditStateResponse,
    AudioLoudnessResponse,
    MediaAudioInfoResponse,
)
from dataforge.platform.ffmpeg.binary import ffmpeg_path
from dataforge.platform.ffmpeg.run import FfmpegCancelled

router = APIRouter()

_RENDER_EDIT_ERRORS: dict[type[Exception], ErrorStatus] = {
    FfmpegCancelled: (409, "The edit was cancelled"),
    ValueError: 400,
}


@router.get("/media/audio-info", response_model=MediaAudioInfoResponse)
def read_media_audio_info(
    path: str = Query(..., description="Absolute path to a video or audio file"),
) -> MediaAudioInfoResponse:
    """Audio stream summary for the gallery inspector and viewer."""
    media = resolve_sounding_file(path)
    if media.suffix.lower() in ISOBMFF_EXTENSIONS:
        try:
            stat = media.stat()
        except OSError:
            stat = None
        if stat is not None:
            info = media_info(media, "video", stat.st_mtime_ns, stat.st_size)
            if info.has_audio is False:
                return MediaAudioInfoResponse(
                    path=str(media),
                    has_audio=False,
                    duration=info.duration,
                    frame_rate=info.frame_rate,
                )

    executable = ffmpeg_path()
    if not executable:
        raise HTTPException(status_code=503, detail=AUDIO_FFMPEG_MISSING_MESSAGE)
    probe = probe_audio(executable, media)
    return MediaAudioInfoResponse(
        path=str(media),
        has_audio=probe.sample_rate is not None,
        codec=probe.codec,
        channels=probe.channels,
        sample_rate=probe.sample_rate,
        kbps=probe.kbps,
        duration=probe.duration,
        frame_rate=probe.frame_rate,
    )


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
    context: ContextDep,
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
    request = AudioEditDirectRequest(spec=body, source_seconds=probe.duration, ffmpeg=executable)

    try:
        result = context.engine.run_and_wait(
            AUDIO_EDIT_DIRECT_OPERATION_ID, media, request, tab=tab or None
        )
        if not isinstance(result.details, AudioEditResponse):
            raise FfmpegCancelled
        return result.details
    except (FfmpegCancelled, ValueError, RuntimeError, OSError) as exc:
        raise _http_error(
            exc, _RENDER_EDIT_ERRORS, missing_tool=AUDIO_FFMPEG_MISSING_MESSAGE
        ) from exc


@router.post("/media/audio-edit/loudness", response_model=AudioLoudnessResponse)
def measure_audio_loudness(
    context: ContextDep,
    path: str = Query(..., description="Absolute path to an audio file"),
    body: AudioEditSpec = ...,
) -> AudioLoudnessResponse:
    """Before the level stage, so the preview's normalize matches the render."""
    source = original_path_for(resolve_editable_audio(path))

    try:
        return AudioLoudnessResponse(
            integrated_lufs=measure_loudness(source, body, media_cache=context.media_cache)
        )
    except (ThumbnailError, ValueError, RuntimeError, OSError) as exc:
        raise _http_error(
            exc, _RENDER_EDIT_ERRORS, missing_tool=AUDIO_FFMPEG_MISSING_MESSAGE
        ) from exc


@router.post("/media/audio-edit/cancel", status_code=204)
def cancel_audio_edit(
    context: ContextDep,
    path: str = Query(..., description="Absolute path to an audio file"),
) -> Response:
    """Silent when there is none; cancels both direct edits and job renders."""
    media = resolve_editable_audio(path)
    context.engine.cancel_target(media, operation_id=AUDIO_EDIT_DIRECT_OPERATION_ID)
    context.claims.cancel(media, "render")

    return Response(status_code=204)


@router.post("/media/audio-edit/revert", response_model=AudioEditResponse)
def revert_audio(
    context: ContextDep,
    path: str = Query(..., description="Absolute path to an audio file"),
) -> AudioEditResponse:
    media = resolve_editable_audio(path)

    try:
        return revert_audio_edit(media, changes=context.changes)
    except (ValueError, OSError) as exc:
        raise _http_error(exc, _RENDER_EDIT_ERRORS) from exc


def _audio_proxy_file(
    context: ContextDep, path: str, original: bool, noise_reduction: float, pitch: int
) -> Path:
    media = resolve_sounding_file(path)
    if not needs_proxy(noise_reduction, pitch):
        raise HTTPException(status_code=400, detail="This sound needs no proxy")
    executable = ffmpeg_path()
    if not executable:
        raise HTTPException(status_code=503, detail=AUDIO_FFMPEG_MISSING_MESSAGE)
    source = original_path_for(media) if original else media
    try:
        return audio_proxy(
            executable,
            source,
            noise_reduction=noise_reduction,
            pitch=pitch,
            media_cache=context.media_cache,
        )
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
    context: ContextDep,
    path: str = _PROXY_PATH_QUERY,
    noise_reduction: float = _PROXY_NOISE_QUERY,
    pitch: int = _PROXY_PITCH_QUERY,
    original: bool = _PROXY_ORIGINAL_QUERY,
    v: str | None = Query(None, description="Client cache-busting token"),
) -> Response:
    proxy = _audio_proxy_file(context, path, original, noise_reduction, pitch)
    # Cache pruning deletes these files mid-stream.
    return MediaFileResponse(
        proxy, media_type="audio/flac", headers={"Cache-Control": _cache_control(v)}
    )


@router.post("/media/audio-proxy", status_code=204)
def prepare_audio_proxy(
    context: ContextDep,
    path: str = _PROXY_PATH_QUERY,
    noise_reduction: float = _PROXY_NOISE_QUERY,
    pitch: int = _PROXY_PITCH_QUERY,
    original: bool = _PROXY_ORIGINAL_QUERY,
) -> Response:
    """So the preview switches without a stall."""
    _audio_proxy_file(context, path, original, noise_reduction, pitch)
    return Response(status_code=204)
