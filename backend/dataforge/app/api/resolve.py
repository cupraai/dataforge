from pathlib import Path

from fastapi import HTTPException

from dataforge.app.catalog import get_default_catalog
from dataforge.assets.constants import (
    AUDIO_EXTENSIONS,
    CANDIDATE_SOURCE_EXTENSIONS,
    CAPTIONED_EXTENSIONS,
    GALLERY_EXTENSIONS,
    GIF_EXTENSION,
    IMAGE_EXTENSIONS,
    MODEL_EXTENSIONS,
    VIDEO_EXTENSIONS,
    WEBP_EXTENSION,
)
from dataforge.assets.folders import resolve_folder
from dataforge.engine import outcome as job_outcome
from dataforge.engine.wire import JobResponse
from dataforge.modules.editing.constants import (
    AUDIO_EDIT_MUXERS,
    IMAGE_EDIT_EXTENSIONS,
    VIDEO_EDIT_EXTENSIONS,
)
from dataforge.platform.files.paths import normalize_user_path
from dataforge.platform.imaging.io import is_animated_webp

__all__ = [
    "job_response",
    "resolve_animated_file",
    "resolve_candidate_media",
    "resolve_candidate_source",
    "resolve_captioned_file",
    "resolve_editable_audio",
    "resolve_editable_image",
    "resolve_editable_video",
    "resolve_folder",
    "resolve_frame_counted_file",
    "resolve_image_file",
    "resolve_media_file",
    "resolve_model_file",
    "resolve_optional_animated_file",
    "resolve_optional_media_file",
    "resolve_sounding_file",
]


def resolve_optional_media_file(path: str) -> Path | None:
    """A missing file is an expected outcome."""
    file_path = normalize_user_path(path)

    if not file_path.is_file():
        return None
    if file_path.suffix.lower() not in GALLERY_EXTENSIONS:
        raise HTTPException(status_code=400, detail="Not a supported media file")

    return file_path


def resolve_media_file(path: str) -> Path:
    file_path = resolve_optional_media_file(path)

    if file_path is None:
        raise HTTPException(status_code=404, detail="Media file not found")

    return file_path


def resolve_captioned_file(path: str) -> Path:
    file_path = resolve_media_file(path)
    if file_path.suffix.lower() not in CAPTIONED_EXTENSIONS:
        raise HTTPException(status_code=400, detail="This file does not take captions")
    return file_path


def resolve_model_file(path: str) -> Path:
    file_path = resolve_media_file(path)
    if file_path.suffix.lower() not in MODEL_EXTENSIONS:
        raise HTTPException(status_code=400, detail="Not a model file")
    return file_path


def resolve_image_file(path: str) -> Path:
    file_path = resolve_media_file(path)

    if file_path.suffix.lower() not in IMAGE_EXTENSIONS:
        raise HTTPException(
            status_code=400, detail="Only image files can be opened in the image viewer"
        )

    return file_path


def resolve_editable_audio(path: str) -> Path:
    file_path = resolve_media_file(path)

    if file_path.suffix.lower() not in AUDIO_EDIT_MUXERS:
        raise HTTPException(
            status_code=400,
            detail=f"{file_path.suffix} files cannot be edited as audio",
        )

    return file_path


def resolve_sounding_file(path: str) -> Path:
    """An audio file, or a video whose sound the editor uses."""
    file_path = resolve_media_file(path)

    if file_path.suffix.lower() not in AUDIO_EXTENSIONS | VIDEO_EXTENSIONS:
        raise HTTPException(status_code=400, detail=f"{file_path.suffix} files have no sound")

    return file_path


def resolve_editable_image(path: str) -> Path:
    file_path = resolve_media_file(path)

    if file_path.suffix.lower() not in IMAGE_EDIT_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"{file_path.suffix} images cannot be edited",
        )

    return file_path


def resolve_candidate_source(path: str) -> Path:
    """The file may already be gone."""
    file_path = normalize_user_path(path)
    if file_path.suffix.lower() not in CANDIDATE_SOURCE_EXTENSIONS:
        raise HTTPException(status_code=400, detail="Not a supported media file")
    return file_path


def resolve_candidate_media(path: str) -> Path:
    """For endpoints that read the file itself."""
    file_path = resolve_media_file(path)
    if file_path.suffix.lower() not in CANDIDATE_SOURCE_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"{file_path.suffix} files cannot hold a candidate",
        )
    return file_path


def resolve_editable_video(path: str) -> Path:
    file_path = resolve_media_file(path)

    if file_path.suffix.lower() not in VIDEO_EDIT_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"{file_path.suffix} videos cannot be edited",
        )

    return file_path


def resolve_optional_animated_file(path: str) -> Path | None:
    """A missing file is an expected outcome."""
    file_path = resolve_optional_media_file(path)

    if file_path is not None and not _is_animated_file(file_path):
        raise HTTPException(status_code=400, detail="Only GIF and animated WebP files have frames")

    return file_path


def resolve_animated_file(path: str) -> Path:
    file_path = resolve_optional_animated_file(path)

    if file_path is None:
        raise HTTPException(status_code=404, detail="Media file not found")

    return file_path


def resolve_frame_counted_file(path: str) -> Path:
    """Any WebP, still or not: the viewer asks to learn which it is."""
    file_path = resolve_media_file(path)

    if file_path.suffix.lower() not in {GIF_EXTENSION, WEBP_EXTENSION}:
        raise HTTPException(status_code=400, detail="Only GIF and WebP files have frames")

    return file_path


def _is_animated_file(path: Path) -> bool:
    suffix = path.suffix.lower()
    return suffix == GIF_EXTENSION or (suffix == WEBP_EXTENSION and is_animated_webp(path))


def job_response(job) -> JobResponse:
    catalog = get_default_catalog()
    return job_outcome.job_response(
        job.to_summary_dict(catalog=catalog),
        rules=catalog.outcome_rules(),
    )
