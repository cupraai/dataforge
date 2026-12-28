import logging
from dataclasses import asdict
from pathlib import Path

from fastapi import APIRouter, HTTPException, Query, Response

from dataforge.app.api._media_helpers import (
    _OPTIONAL_DESCRIPTION,
    _ORIGINAL_DESCRIPTION,
    _cache_control,
    _gone,
    _served_file,
)
from dataforge.app.api.resolve import (
    resolve_folder,
    resolve_image_file,
    resolve_media_file,
    resolve_model_file,
    resolve_optional_media_file,
)
from dataforge.app.context import ContextDep
from dataforge.app.file_response import MediaFileResponse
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
from dataforge.assets.edit_state import original_path_for
from dataforge.assets.folders import MediaPreviewError, open_file_in_default_viewer
from dataforge.assets.media_cache import ThumbnailError
from dataforge.assets.probe.audio_info import is_adts
from dataforge.assets.rename import rename_media_file
from dataforge.assets.stars import starred_us_from_text
from dataforge.assets.transfer import TransferMode, preview_media_transfer, transfer_media_batch
from dataforge.assets.wire import (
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
from dataforge.modules.editing.audio_effects import ADTS_PLAYBACK_SUFFIX, adts_playback_copy
from dataforge.modules.models.header import model_info
from dataforge.modules.models.wire import ModelInfoResponse
from dataforge.platform.ffmpeg.binary import ffmpeg_path
from dataforge.platform.files.paths import normalize_user_path

logger = logging.getLogger(__name__)

router = APIRouter()


@router.get("/media")
def serve_media(
    context: ContextDep,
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
            rendition = context.thumbnails.get_or_create_display_image(file_path)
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

    playback = (
        _adts_playback(served_path, context.media_cache)
        if file_path.suffix.lower() in AUDIO_EXTENSIONS
        else None
    )
    if playback is not None:
        served_path, media_type = playback, MEDIA_MIME_TYPES[ADTS_PLAYBACK_SUFFIX]

    # Windows cannot lock deletes on a share-delete handle.
    return MediaFileResponse(
        served_path, media_type=media_type, headers={"Cache-Control": _cache_control(v)}
    )


def _adts_playback(source: Path, media_cache) -> Path | None:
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
        return adts_playback_copy(executable, source, media_cache=media_cache)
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
    context: ContextDep,
    path: str = Query(..., description="Absolute path to image or video file"),
) -> MediaDeleteResponse:
    file_path = resolve_media_file(path)

    try:
        result = delete_media_with_sidecars(file_path, changes=context.changes)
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
def clean_up_after_delete(body: MediaCleanupRequest, context: ContextDep) -> MediaDeleteResponse:
    """Such as a caption another program held."""
    media = _deleted_media_path(body.path)
    try:
        files = [normalize_user_path(raw) for raw in body.files]
        return MediaDeleteResponse.model_validate(
            delete_leftovers(media, files, changes=context.changes)
        )
    except MediaReappearedError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/media/restore", response_model=MediaRestoreResponse)
def restore_deleted_media(body: MediaRestoreRequest, context: ContextDep) -> MediaRestoreResponse:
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
        restore_media_with_sidecars(media, files, starred_us, changes=context.changes)
    )


@router.post("/media/rename", response_model=RenameResponse)
def rename_media(
    context: ContextDep,
    path: str = Query(..., description="Absolute path to image, video or audio file"),
    name: str = Query(..., description="New file name without its extension"),
) -> RenameResponse:
    return RenameResponse.model_validate(
        rename_media_file(resolve_media_file(path), name, changes=context.changes)
    )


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
    context: ContextDep,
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
    result = transfer_media_batch(
        folder, source_paths, changes=context.changes, mode=mode, overwrite=overwrite
    )
    result["failed"] = [*result["failed"], *missing]
    return MediaTransferResponse.model_validate(result)


@router.post("/media/move/preview", response_model=MediaTransferPreviewResponse)
@router.post("/media/copy/preview", response_model=MediaTransferPreviewResponse)
def preview_transfer_media(
    context: ContextDep,
    destination: str = Query(..., description="Absolute path to destination folder"),
    body: MediaTransferPreviewRequest = ...,
) -> MediaTransferPreviewResponse:
    """Move and copy collide on the same names."""
    source_paths, _missing = _resolve_transfer_sources(body.paths)
    return MediaTransferPreviewResponse.model_validate(
        preview_media_transfer(
            resolve_folder(destination), source_paths, companions=context.companions
        )
    )


_DESTINATION_QUERY = Query(..., description="Absolute path to destination folder")
_OVERWRITE_QUERY = Query(
    False, description="Replace files that already exist in the destination folder"
)


@router.post("/media/move", response_model=MediaTransferResponse)
def move_media(
    context: ContextDep,
    destination: str = _DESTINATION_QUERY,
    overwrite: bool = _OVERWRITE_QUERY,
    body: MediaTransferRequest = ...,
) -> MediaTransferResponse:
    return _transfer(context, destination, body.paths, mode="move", overwrite=overwrite)


@router.post("/media/copy", response_model=MediaTransferResponse)
def copy_media(
    context: ContextDep,
    destination: str = _DESTINATION_QUERY,
    overwrite: bool = _OVERWRITE_QUERY,
    body: MediaTransferRequest = ...,
) -> MediaTransferResponse:
    return _transfer(context, destination, body.paths, mode="copy", overwrite=overwrite)
