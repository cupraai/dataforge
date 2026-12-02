from fastapi import APIRouter, HTTPException

from api_errors import folder_not_found
from automation.check_quality import FFMPEG_MISSING_MESSAGE, media_quality_findings, quality_target
from automation_settings import get_automation_settings
from constants import MEDIA_EXTENSIONS, VIDEO_EXTENSIONS
from ffmpeg_bin import require_ffmpeg
from folder_scan import scan_folder
from media_listing import media_items_named
from quality_findings import delete_quality_file, save_quality_findings
from routes._helpers import resolve_media_file
from schemas import (
    GalleryItem,
    QualityCheckRequest,
    QualityCheckResponse,
    QualityDismissRequest,
    QualityDismissResponse,
)

router = APIRouter()


@router.post("/quality/dismiss", response_model=QualityDismissResponse)
def dismiss_quality_findings(request: QualityDismissRequest) -> QualityDismissResponse:
    """Leaves every file as it is."""
    # Resolved up front, so a missing file clears nothing.
    paths = [resolve_media_file(raw) for raw in request.paths]

    cleared: list[str] = []
    failed: list[str] = []
    for path in paths:
        try:
            delete_quality_file(path)
        except OSError:
            failed.append(path.name)
            continue
        cleared.append(path.name)

    return QualityDismissResponse(cleared=cleared, failed=failed)


@router.post("/quality/check", response_model=QualityCheckResponse)
def check_media_quality(request: QualityCheckRequest) -> QualityCheckResponse:
    """Checks one file again, such as right after an edit, and saves what it finds."""
    path = resolve_media_file(request.path)
    if path.suffix.lower() not in MEDIA_EXTENSIONS:
        raise HTTPException(status_code=400, detail="Check quality only checks images and videos")

    settings = get_automation_settings(folder_path=str(path.parent)).check_quality
    try:
        ffmpeg = (
            require_ffmpeg(None, FFMPEG_MISSING_MESSAGE)
            if path.suffix.lower() in VIDEO_EXTENSIONS
            else ""
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    try:
        # Taken before the read, so an edit landing meanwhile leaves the findings stale.
        stat = path.stat()
        findings = media_quality_findings(path, quality_target(settings), ffmpeg)
        save_quality_findings(path, findings, size=stat.st_size, mtime_ns=stat.st_mtime_ns)
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"Could not check {path.name}: {exc}") from exc

    scan = scan_folder(path.parent)
    if scan is None:
        raise folder_not_found()
    listed = media_items_named(scan, {path.name})
    if not listed:
        raise HTTPException(status_code=404, detail="Media file not found")
    return QualityCheckResponse(item=GalleryItem(**listed[0]))
