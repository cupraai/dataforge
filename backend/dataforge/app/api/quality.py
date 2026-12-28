from fastapi import APIRouter, HTTPException

from dataforge.app.api.resolve import resolve_media_file
from dataforge.app.context import ContextDep
from dataforge.assets.constants import MEDIA_EXTENSIONS, VIDEO_EXTENSIONS
from dataforge.assets.errors import folder_not_found
from dataforge.assets.scan import scan_folder
from dataforge.library.listing import media_items_named
from dataforge.library.wire import GalleryItem, QualityCheckResponse
from dataforge.modules.review.operations.check_quality import (
    FFMPEG_MISSING_MESSAGE,
    media_quality_findings,
    quality_target,
)
from dataforge.modules.review.quality_findings import delete_quality_file, save_quality_findings
from dataforge.modules.review.wire import (
    CheckQualityJobSettings,
    QualityCheckRequest,
    QualityDismissRequest,
    QualityDismissResponse,
)
from dataforge.platform.ffmpeg.binary import require_ffmpeg
from dataforge.platform.files.paths import preference_folder_key

router = APIRouter()


@router.post("/quality/dismiss", response_model=QualityDismissResponse)
def dismiss_quality_findings(
    request: QualityDismissRequest, context: ContextDep
) -> QualityDismissResponse:
    """Leaves every file as it is."""
    # Resolved up front, so a missing file clears nothing.
    paths = [resolve_media_file(raw) for raw in request.paths]

    cleared: list[str] = []
    failed: list[str] = []
    for path in paths:
        try:
            delete_quality_file(path, changes=context.changes)
        except OSError:
            failed.append(path.name)
            continue
        cleared.append(path.name)

    return QualityDismissResponse(cleared=cleared, failed=failed)


@router.post("/quality/check", response_model=QualityCheckResponse)
def check_media_quality(request: QualityCheckRequest, context: ContextDep) -> QualityCheckResponse:
    """Checks one file again, such as right after an edit, and saves what it finds."""
    path = resolve_media_file(request.path)
    if path.suffix.lower() not in MEDIA_EXTENSIONS:
        raise HTTPException(status_code=400, detail="Check quality only checks images and videos")

    quality_memory = context.catalog.get("check_quality").memory
    assert quality_memory is not None
    settings = CheckQualityJobSettings.model_validate(
        quality_memory.load(context.db, preference_folder_key(str(path.parent)))
    )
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
        save_quality_findings(
            path,
            findings,
            size=stat.st_size,
            mtime_ns=stat.st_mtime_ns,
            changes=context.changes,
        )
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"Could not check {path.name}: {exc}") from exc

    scan = scan_folder(path.parent)
    if scan is None:
        raise folder_not_found()
    listed = media_items_named(scan, {path.name}, snapshots=context.snapshots)
    if not listed:
        raise HTTPException(status_code=404, detail="Media file not found")
    return QualityCheckResponse(item=GalleryItem(**listed[0]))
