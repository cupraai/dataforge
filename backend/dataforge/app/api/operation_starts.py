from fastapi import APIRouter, HTTPException, Query

from dataforge.app.api.resolve import job_response, resolve_folder
from dataforge.app.operation_settings import remember_job_settings
from dataforge.engine.manager import JobType, job_manager
from dataforge.engine.scope import resolve_selected_media
from dataforge.engine.wire import JobResponse, JobSelectionRequest
from dataforge.library.wire import BatchRenameStartRequest
from dataforge.modules.captions.wire import (
    AutoCaptionStartRequest,
    BackupCaptionsStartRequest,
    CheckCaptionRulesStartRequest,
    EditCaptionsStartRequest,
    ReplaceCaptionsStartRequest,
    RestoreCaptionsStartRequest,
    SetCaptionsStartRequest,
    VerifyCaptionsStartRequest,
)
from dataforge.modules.editing.wire import (
    AutoAdjustStartRequest,
    ResizeStartRequest,
    SplitVideoStartRequest,
    StripMetadataStartRequest,
    TrimVideoStartRequest,
    WatermarkStartRequest,
)
from dataforge.modules.generation.wire import ComfyRunStartRequest, ComfyShowcaseStartRequest
from dataforge.modules.review.wire import CheckQualityStartRequest, FindDuplicatesStartRequest

router = APIRouter()

FOLDER_QUERY = Query(..., description="Absolute path to the folder the job runs on")


def _start_job(job_type: JobType, path: str, body: JobSelectionRequest) -> JobResponse:
    """And remember what it ran with."""
    folder = resolve_folder(path)
    try:
        selected_paths = resolve_selected_media(folder, body.paths)
        job = job_manager.queue_job(
            job_type,
            folder,
            selected_paths=selected_paths,
            start_settings=body.model_dump(mode="json", exclude={"paths"}),
            **body.model_dump(exclude={"paths"}),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    # Only a job that actually queued is remembered.
    remember_job_settings(job_type, body, folder_path=str(folder))
    return job_response(job)


@router.post("/automation/auto-caption", response_model=JobResponse)
def start_auto_caption(
    path: str = FOLDER_QUERY, body: AutoCaptionStartRequest = AutoCaptionStartRequest()
) -> JobResponse:
    return _start_job("auto_caption", path, body)


@router.post("/automation/set-captions", response_model=JobResponse)
def start_set_captions_job(
    path: str = FOLDER_QUERY, body: SetCaptionsStartRequest = SetCaptionsStartRequest()
) -> JobResponse:
    return _start_job("set_captions", path, body)


@router.post("/automation/replace-captions", response_model=JobResponse)
def start_replace_captions_job(
    path: str = FOLDER_QUERY, body: ReplaceCaptionsStartRequest = ReplaceCaptionsStartRequest()
) -> JobResponse:
    return _start_job("replace_captions", path, body)


@router.post("/automation/find-duplicates", response_model=JobResponse)
def start_find_duplicates_job(
    path: str = FOLDER_QUERY, body: FindDuplicatesStartRequest = FindDuplicatesStartRequest()
) -> JobResponse:
    return _start_job("find_duplicates", path, body)


@router.post("/automation/check-quality", response_model=JobResponse)
def start_check_quality_job(
    path: str = FOLDER_QUERY, body: CheckQualityStartRequest = CheckQualityStartRequest()
) -> JobResponse:
    return _start_job("check_quality", path, body)


@router.post("/automation/check-caption-rules", response_model=JobResponse)
def start_check_caption_rules_job(
    path: str = FOLDER_QUERY, body: CheckCaptionRulesStartRequest = CheckCaptionRulesStartRequest()
) -> JobResponse:
    return _start_job("check_caption_rules", path, body)


@router.post("/automation/strip-metadata", response_model=JobResponse)
def start_strip_metadata_job(
    path: str = FOLDER_QUERY, body: StripMetadataStartRequest = StripMetadataStartRequest()
) -> JobResponse:
    return _start_job("strip_metadata", path, body)


@router.post("/automation/batch-rename", response_model=JobResponse)
def start_batch_rename_job(
    path: str = FOLDER_QUERY, body: BatchRenameStartRequest = BatchRenameStartRequest()
) -> JobResponse:
    return _start_job("batch_rename", path, body)


@router.post("/automation/backup-captions", response_model=JobResponse)
def start_backup_captions_job(
    path: str = FOLDER_QUERY, body: BackupCaptionsStartRequest = BackupCaptionsStartRequest()
) -> JobResponse:
    return _start_job("backup_captions", path, body)


@router.post("/automation/auto-adjust", response_model=JobResponse)
def start_auto_adjust_job(
    path: str = FOLDER_QUERY, body: AutoAdjustStartRequest = AutoAdjustStartRequest()
) -> JobResponse:
    return _start_job("auto_adjust", path, body)


@router.post("/automation/resize", response_model=JobResponse)
def start_resize_job(
    path: str = FOLDER_QUERY, body: ResizeStartRequest = ResizeStartRequest()
) -> JobResponse:
    return _start_job("resize", path, body)


@router.post("/automation/split-video", response_model=JobResponse)
def start_split_video_job(
    path: str = FOLDER_QUERY, body: SplitVideoStartRequest = SplitVideoStartRequest()
) -> JobResponse:
    return _start_job("split_video", path, body)


@router.post("/automation/trim-video", response_model=JobResponse)
def start_trim_video_job(
    path: str = FOLDER_QUERY, body: TrimVideoStartRequest = TrimVideoStartRequest()
) -> JobResponse:
    return _start_job("trim_video", path, body)


@router.post("/automation/restore-captions", response_model=JobResponse)
def start_restore_captions_job(
    path: str = FOLDER_QUERY, body: RestoreCaptionsStartRequest = RestoreCaptionsStartRequest()
) -> JobResponse:
    return _start_job("restore_captions", path, body)


@router.post("/automation/verify-captions", response_model=JobResponse)
def start_verify_captions_job(
    path: str = FOLDER_QUERY, body: VerifyCaptionsStartRequest = VerifyCaptionsStartRequest()
) -> JobResponse:
    return _start_job("verify_captions", path, body)


@router.post("/automation/edit-captions", response_model=JobResponse)
def start_edit_captions_job(
    path: str = FOLDER_QUERY, body: EditCaptionsStartRequest = EditCaptionsStartRequest()
) -> JobResponse:
    return _start_job("edit_captions", path, body)


@router.post("/automation/watermark", response_model=JobResponse)
def start_watermark_job(
    path: str = FOLDER_QUERY, body: WatermarkStartRequest = WatermarkStartRequest()
) -> JobResponse:
    return _start_job("watermark", path, body)


@router.post("/automation/comfy-run", response_model=JobResponse)
def start_comfy_run_job(
    path: str = FOLDER_QUERY, body: ComfyRunStartRequest = ComfyRunStartRequest()
) -> JobResponse:
    return _start_job("comfy_run", path, body)


@router.post("/automation/comfy-showcase", response_model=JobResponse)
def start_comfy_showcase_job(
    path: str = FOLDER_QUERY, body: ComfyShowcaseStartRequest = ComfyShowcaseStartRequest()
) -> JobResponse:
    return _start_job("comfy_showcase", path, body)
