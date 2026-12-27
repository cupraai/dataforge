import asyncio
from copy import deepcopy
from dataclasses import asdict, replace

from fastapi import APIRouter, File, HTTPException, Query, Response, UploadFile

from dataforge.app.api.resolve import job_response, resolve_folder
from dataforge.app.operation_settings import remember_job_settings
from dataforge.engine.manager import JobType, job_manager
from dataforge.engine.scope import resolve_selected_media
from dataforge.engine.wire import JobResponse, JobSelectionRequest
from dataforge.library.wire import BatchRenameStartRequest
from dataforge.modules.captions.operations.auto_caption import preview_auto_caption
from dataforge.modules.captions.operations.backup_captions import preview_restore_captions
from dataforge.modules.captions.operations.edit_captions import preview_caption_edits
from dataforge.modules.captions.operations.replace_captions import preview_caption_replacements
from dataforge.modules.captions.wire import (
    AutoCaptionPreviewRequest,
    AutoCaptionPreviewResponse,
    AutoCaptionStartRequest,
    BackupCaptionsStartRequest,
    CheckCaptionRulesStartRequest,
    EditCaptionsPreviewRequest,
    EditCaptionsPreviewResponse,
    EditCaptionsStartRequest,
    ReplaceCaptionsPreviewRequest,
    ReplaceCaptionsPreviewResponse,
    ReplaceCaptionsStartRequest,
    RestoreCaptionsPreviewRequest,
    RestoreCaptionsPreviewResponse,
    RestoreCaptionsStartRequest,
    SetCaptionsStartRequest,
    VerifyCaptionsStartRequest,
)
from dataforge.modules.editing.operations.resize import preview_resize
from dataforge.modules.editing.operations.watermark import (
    read_watermark_image_info,
    save_watermark_image,
    watermark_image_path,
)
from dataforge.modules.editing.wire import (
    AutoAdjustStartRequest,
    ResizePreviewRequest,
    ResizePreviewResponse,
    ResizeStartRequest,
    SplitVideoStartRequest,
    StripMetadataStartRequest,
    TrimVideoStartRequest,
    WatermarkImageInfo,
    WatermarkStartRequest,
)
from dataforge.modules.generation import showcase_sets
from dataforge.modules.generation.loras import list_comfy_loras
from dataforge.modules.generation.operations.generate import load_generation
from dataforge.modules.generation.prompts.extract import extract_graph_branch
from dataforge.modules.generation.wire import (
    ComfyLogsResponse,
    ComfyLorasResponse,
    ComfyOutputBranch,
    ComfyPresetInput,
    ComfyPresetMapResponse,
    ComfyPresetsResponse,
    ComfyPresetSummary,
    ComfyPresetTextResponse,
    ComfyRunStartRequest,
    ComfyShowcaseSet,
    ComfyShowcaseSetsResponse,
    ComfyShowcaseStartRequest,
    ComfyWorkflowMapRequest,
)
from dataforge.modules.review.wire import CheckQualityStartRequest, FindDuplicatesStartRequest
from dataforge.platform.comfy.client import probe_available, read_log_lines
from dataforge.platform.comfy.settings import get_comfy_base_url
from dataforge.platform.comfy.workflows import (
    ComfyWorkflow,
    ComfyWorkflowError,
    generation_seed_nodes,
    list_comfy_presets,
    parse_comfy_workflow,
    read_comfy_preset_text,
    resolve_custom_inputs,
    with_run_values,
)
from dataforge.platform.files.paths import path_leaf_name
from dataforge.platform.time_format import format_iso_timestamp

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


@router.post("/automation/auto-caption/preview", response_model=AutoCaptionPreviewResponse)
def preview_auto_caption_job(
    path: str = FOLDER_QUERY,
    body: AutoCaptionPreviewRequest = AutoCaptionPreviewRequest(),
) -> AutoCaptionPreviewResponse:
    """POST, so a large selection fits in the body."""
    folder = resolve_folder(path)
    try:
        selected_paths = resolve_selected_media(folder, body.paths)
        preview = preview_auto_caption(
            folder,
            selected_paths=selected_paths,
            caption_format=body.caption_format,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return AutoCaptionPreviewResponse.model_validate(preview)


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


@router.post("/automation/replace-captions/preview", response_model=ReplaceCaptionsPreviewResponse)
def preview_replace_captions_job(
    path: str = FOLDER_QUERY,
    body: ReplaceCaptionsPreviewRequest = ReplaceCaptionsPreviewRequest(),
) -> ReplaceCaptionsPreviewResponse:
    """POST because a regex can be long."""
    folder = resolve_folder(path)

    try:
        selected_paths = resolve_selected_media(folder, body.paths)
        preview = preview_caption_replacements(
            folder,
            mode=body.mode,
            search=body.search,
            replacement=body.replacement,
            use_regex=body.use_regex,
            case_sensitive=body.case_sensitive,
            selected_paths=selected_paths,
        )
    except ValueError as exc:
        # An unusable edit is normal while typing, so it is a body field.
        return ReplaceCaptionsPreviewResponse(folder=str(folder), error=str(exc))

    return ReplaceCaptionsPreviewResponse.model_validate(preview)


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


@router.post("/automation/resize/preview", response_model=ResizePreviewResponse)
def preview_resize_job(
    path: str = FOLDER_QUERY, body: ResizePreviewRequest = ResizePreviewRequest()
) -> ResizePreviewResponse:
    """POST, so a large selection fits in the body."""
    folder = resolve_folder(path)
    try:
        selected_paths = resolve_selected_media(folder, body.paths)
        return ResizePreviewResponse(sources=preview_resize(folder, selected_paths))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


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


@router.post("/automation/restore-captions/preview", response_model=RestoreCaptionsPreviewResponse)
def preview_restore_captions_job(
    path: str = FOLDER_QUERY,
    body: RestoreCaptionsPreviewRequest = RestoreCaptionsPreviewRequest(),
) -> RestoreCaptionsPreviewResponse:
    """POST, so a large selection fits in the body."""
    folder = resolve_folder(path)
    try:
        selected_paths = resolve_selected_media(folder, body.paths)
        preview = preview_restore_captions(folder, selected_paths=selected_paths)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return RestoreCaptionsPreviewResponse.model_validate(preview)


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


@router.post("/automation/edit-captions/preview", response_model=EditCaptionsPreviewResponse)
def preview_edit_captions(
    path: str = FOLDER_QUERY,
    body: EditCaptionsPreviewRequest = EditCaptionsPreviewRequest(),
) -> EditCaptionsPreviewResponse:
    folder = resolve_folder(path)
    try:
        selected_paths = resolve_selected_media(folder, body.paths)
        return preview_caption_edits(
            folder,
            selected_paths=selected_paths,
            **body.model_dump(exclude={"paths"}),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/automation/watermark", response_model=JobResponse)
def start_watermark_job(
    path: str = FOLDER_QUERY, body: WatermarkStartRequest = WatermarkStartRequest()
) -> JobResponse:
    return _start_job("watermark", path, body)


@router.get("/automation/watermark/image/info", response_model=WatermarkImageInfo)
def get_watermark_image_info() -> WatermarkImageInfo:
    return read_watermark_image_info()


@router.get(
    "/automation/watermark/image",
    response_class=Response,
    responses={200: {"content": {"image/png": {}}}, 404: {"description": "No PNG is stored"}},
)
def get_watermark_image() -> Response:
    try:
        content = watermark_image_path().read_bytes()
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="No PNG watermark is stored") from exc
    # Bytes, so an upload never replaces an open file.
    return Response(content=content, media_type="image/png", headers={"Cache-Control": "no-store"})


@router.put("/automation/watermark/image", response_model=WatermarkImageInfo)
async def put_watermark_image(
    file: UploadFile = File(..., description="The PNG to use as the watermark"),
) -> WatermarkImageInfo:
    try:
        return await asyncio.to_thread(save_watermark_image, file.file)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except OSError as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to save the PNG watermark: {exc}"
        ) from exc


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


@router.get("/automation/comfy-showcase/loras", response_model=ComfyLorasResponse)
def list_comfy_showcase_loras() -> ComfyLorasResponse:
    """Always a 200: a stopped ComfyUI is just unavailable."""
    return list_comfy_loras()


@router.get("/automation/comfy-showcase/sets", response_model=ComfyShowcaseSetsResponse)
def list_comfy_showcase_sets() -> ComfyShowcaseSetsResponse:
    return showcase_sets.list_showcase_sets()


@router.put("/automation/comfy-showcase/sets", response_model=ComfyShowcaseSetsResponse)
def save_comfy_showcase_set(body: ComfyShowcaseSet) -> ComfyShowcaseSetsResponse:
    try:
        return showcase_sets.save_showcase_set(body)
    except showcase_sets.TooManyShowcaseSetsError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@router.delete("/automation/comfy-showcase/sets", response_model=ComfyShowcaseSetsResponse)
def delete_comfy_showcase_set(
    name: str = Query(..., description="The set's name, matched ignoring case"),
) -> ComfyShowcaseSetsResponse:
    return showcase_sets.delete_showcase_set(name)


@router.get("/automation/comfy-process/presets", response_model=ComfyPresetsResponse)
def list_comfy_process_presets() -> ComfyPresetsResponse:
    """And whether ComfyUI is answering."""
    return ComfyPresetsResponse(
        presets=[
            ComfyPresetSummary(
                name=preset.name,
                modified_at=format_iso_timestamp(preset.modified_at),
                accepts_prompt=preset.accepts_prompt,
                accepts_seed=preset.accepts_seed,
                inputs=[
                    ComfyPresetInput(name=entry.name, kind=entry.kind, default=entry.default)
                    for entry in preset.custom_inputs
                ],
                generates=preset.generates,
                accepts_loras=preset.accepts_loras,
                source_kind=preset.source_kind,
                accepts_generation_seed=preset.accepts_generation_seed,
                saved_seed=preset.saved_seed,
            )
            for preset in list_comfy_presets()
        ],
        available=probe_available(),
        base_url=get_comfy_base_url(),
    )


@router.get("/automation/comfy-process/logs", response_model=ComfyLogsResponse)
def get_comfy_process_logs() -> ComfyLogsResponse:
    """Always a 200: a stopped or too-old ComfyUI is just unavailable."""
    lines = read_log_lines()
    if lines is None:
        return ComfyLogsResponse(available=False)

    return ComfyLogsResponse(lines=lines, available=True)


@router.get("/automation/comfy-process/presets/{name}", response_model=ComfyPresetTextResponse)
def get_comfy_process_preset(name: str) -> ComfyPresetTextResponse:
    try:
        return ComfyPresetTextResponse(name=name, content=read_comfy_preset_text(name))
    except ComfyWorkflowError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


def _map_workflow(body: ComfyWorkflowMapRequest) -> ComfyWorkflow:
    """A missing preset is a 404; one that will not parse raises."""
    if body.source is not None:
        try:
            return load_generation("", body.source.model_dump())
        except ValueError as exc:
            raise ComfyWorkflowError(str(exc)) from exc
    try:
        raw = read_comfy_preset_text(body.preset)
    except ComfyWorkflowError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return parse_comfy_workflow(raw, source=body.preset)


@router.post("/automation/comfy-process/map", response_model=ComfyPresetMapResponse)
def map_comfy_workflow(body: ComfyWorkflowMapRequest) -> ComfyPresetMapResponse:
    """A switch shows the branch it picks; a broken workflow says why."""
    try:
        workflow = _map_workflow(body)
    except ComfyWorkflowError as exc:
        return ComfyPresetMapResponse(name=body.preset, error=str(exc))

    generates = body.source is not None or body.mode == "generate"
    if generates:
        # Seeded as the job seeds it, even when it loads a start file.
        workflow = replace(workflow, seed_nodes=generation_seed_nodes(workflow))
    try:
        values = resolve_custom_inputs(workflow, body.inputs)
    except ComfyWorkflowError:
        # A value the job would refuse draws the graph as saved.
        values = {}
    prompt_text = body.prompt_text.strip()
    graph = with_run_values(
        workflow,
        deepcopy(workflow.prompt),
        seed=body.seed,
        prompt_text=prompt_text or None,
        custom_values=values,
    )
    branch = extract_graph_branch(
        graph,
        workflow.output_node,
        source_node=workflow.input_node,
        prompt_node=workflow.prompt_node,
        generates=generates,
        start_name=path_leaf_name(body.start_path) if body.start_path else None,
        prompt_typed=bool(prompt_text),
    )
    return ComfyPresetMapResponse(
        name=workflow.preset,
        branch=None if branch is None else ComfyOutputBranch.model_validate(asdict(branch)),
    )
