"""Temporary adapter wrapping the 18 non-pilot legacy jobs as :class:`Operation`.

Keeping this adapter in ``dataforge.app`` eliminates all 23 upward imports from
``dataforge.engine.manager`` while preserving existing job execution, workflow step conversion,
and caption undo behavior until Wave 3 ports each operation natively and T3.9 deletes this file.
"""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path
from typing import Any

from pydantic import BaseModel

from dataforge.app import operation_settings as app_operation_settings
from dataforge.app.wire import ComfyRunRunSettings, ComfyRunSettingsResponse
from dataforge.assets.constants import CAPTION_RULES_FILENAME, SYSPROMPT_FILENAME
from dataforge.assets.edit_state import sweep_edit_temp_files
from dataforge.engine.constants import JOB_TYPE_LABELS
from dataforge.engine.model import JobSpec, JobStep, stored_int
from dataforge.engine.operation import (
    Operation,
    PlanContext,
    RunContext,
    RunResult,
    RunStats,
    Scope,
    SettingsMemory,
    UndoOutcome,
    UndoRecords,
    Verdict,
)
from dataforge.engine.outcome import OutcomeRules, finished_cleanly, warning_message
from dataforge.engine.wire import JobType, OperationPlan, SampleMode, ServiceNeed, UndoKind
from dataforge.library.operations.batch_rename import (
    OUTCOME_RULES as BATCH_RENAME_OUTCOME_RULES,
)
from dataforge.library.operations.batch_rename import (
    normalize_start_number,
    rename_media_error_message,
    restore_interrupted_rename,
    run_rename_media_job,
    validate_rename_media_folder,
)
from dataforge.library.wire import BatchRenameJobSettings
from dataforge.modules.captions.files import CaptionUndo, journal_caption_writes
from dataforge.modules.captions.operations.auto_caption import (
    OUTCOME_RULES as AUTO_CAPTION_OUTCOME_RULES,
)
from dataforge.modules.captions.operations.auto_caption import (
    auto_caption_failure_message,
    run_auto_caption_job,
    validate_auto_caption_folder,
)
from dataforge.modules.captions.operations.backup_captions import (
    BACKUP_OUTCOME_RULES,
    RESTORE_OUTCOME_RULES,
    backup_captions_error_message,
    restore_captions_error_message,
    run_backup_captions_job,
    run_restore_captions_job,
    validate_backup_captions_folder,
    validate_restore_captions_folder,
)
from dataforge.modules.captions.operations.check_caption_rules import (
    OUTCOME_RULES as CHECK_CAPTION_RULES_OUTCOME_RULES,
)
from dataforge.modules.captions.operations.check_caption_rules import (
    check_caption_rules_error_message,
    run_check_caption_rules_job,
    validate_check_caption_rules_folder,
)
from dataforge.modules.captions.operations.edit_captions import (
    OUTCOME_RULES as EDIT_CAPTIONS_OUTCOME_RULES,
)
from dataforge.modules.captions.operations.edit_captions import (
    edit_captions_failure_message,
    preview_caption_edits,
    run_edit_captions_job,
    validate_edit_captions_folder,
)
from dataforge.modules.captions.operations.replace_captions import (
    DEFAULT_MODE as DEFAULT_REPLACE_MODE,
)
from dataforge.modules.captions.operations.replace_captions import (
    OUTCOME_RULES as REPLACE_CAPTIONS_OUTCOME_RULES,
)
from dataforge.modules.captions.operations.replace_captions import (
    replace_captions_error_message,
    run_replace_captions_job,
    validate_replace_captions_folder,
)
from dataforge.modules.captions.operations.set_captions import (
    OUTCOME_RULES as SET_CAPTIONS_OUTCOME_RULES,
)
from dataforge.modules.captions.operations.set_captions import (
    run_set_captions_job,
    set_captions_error_message,
    validate_set_captions_folder,
)
from dataforge.modules.captions.operations.verify_captions import (
    OUTCOME_RULES as VERIFY_CAPTIONS_OUTCOME_RULES,
)
from dataforge.modules.captions.operations.verify_captions import (
    run_verify_captions_job,
    validate_verify_captions_folder,
    verify_captions_failure_message,
)
from dataforge.modules.captions.undo import undo_caption_writes, undo_record
from dataforge.modules.captions.wire import (
    AutoCaptionJobSettings,
    BackupCaptionsJobSettings,
    EditCaptionsJobSettings,
    EditCaptionsPreviewResponse,
    EditCaptionsRunSettings,
    ReplaceCaptionsJobSettings,
    ReplaceCaptionsRunSettings,
    SetCaptionsJobSettings,
    SetCaptionsRunSettings,
    VerifyCaptionsJobSettings,
)
from dataforge.modules.editing.operations.auto_adjust import (
    OUTCOME_RULES as AUTO_ADJUST_OUTCOME_RULES,
)
from dataforge.modules.editing.operations.auto_adjust import (
    auto_adjust_error_message,
    run_auto_adjust_job,
    validate_auto_adjust_folder,
)
from dataforge.modules.editing.operations.resize import (
    OUTCOME_RULES as RESIZE_OUTCOME_RULES,
)
from dataforge.modules.editing.operations.resize import (
    resize_error_message,
    run_resize_job,
    validate_resize_folder,
)
from dataforge.modules.editing.operations.split_video import (
    OUTCOME_RULES as SPLIT_VIDEO_OUTCOME_RULES,
)
from dataforge.modules.editing.operations.split_video import (
    recover_split_video_folder,
    run_split_video_job,
    split_video_error_message,
    validate_split_video_folder,
)
from dataforge.modules.editing.operations.strip_metadata import (
    OUTCOME_RULES as STRIP_METADATA_OUTCOME_RULES,
)
from dataforge.modules.editing.operations.strip_metadata import (
    run_strip_metadata_job,
    strip_metadata_error_message,
    sweep_strip_leftovers,
    validate_strip_metadata_folder,
)
from dataforge.modules.editing.operations.trim_video import (
    OUTCOME_RULES as TRIM_VIDEO_OUTCOME_RULES,
)
from dataforge.modules.editing.operations.trim_video import (
    run_trim_video_job,
    trim_video_error_message,
    validate_trim_video_folder,
)
from dataforge.modules.editing.operations.watermark import (
    DEFAULT_WATERMARK_IMAGE_OPACITY,
    DEFAULT_WATERMARK_IMAGE_POSITION,
    DEFAULT_WATERMARK_IMAGE_SIZE,
    DEFAULT_WATERMARK_OPACITY,
    DEFAULT_WATERMARK_POSITION,
    DEFAULT_WATERMARK_SIZE,
    recover_watermark_folder,
    run_watermark_job,
    validate_watermark_folder,
    watermark_error_message,
)
from dataforge.modules.editing.operations.watermark import (
    OUTCOME_RULES as WATERMARK_OUTCOME_RULES,
)
from dataforge.modules.editing.wire import (
    AutoAdjustRunSettings,
    ResizeJobSettings,
    ResizeRunSettings,
    SplitVideoJobSettings,
    WatermarkJobSettings,
)
from dataforge.modules.generation.operation_settings import (
    COMFY_FOLDER_STORE,
    get_comfy_run_settings_payload,
    remember_comfy_run_settings,
)
from dataforge.modules.generation.operations.comfy_run import (
    OUTCOME_RULES as COMFY_RUN_OUTCOME_RULES,
)
from dataforge.modules.generation.operations.comfy_run import (
    comfy_generate_error_message,
    comfy_process_error_message,
    comfy_run_generates,
    run_comfy_run_job,
    validate_comfy_run_folder,
)
from dataforge.modules.generation.operations.comfy_showcase import (
    OUTCOME_RULES as COMFY_SHOWCASE_OUTCOME_RULES,
)
from dataforge.modules.generation.operations.comfy_showcase import (
    comfy_showcase_error_message,
    run_comfy_showcase_job,
)
from dataforge.modules.generation.showcase_plan import plan_showcase
from dataforge.modules.generation.wire import (
    ComfyEditJobSettings,
    ComfyRunMode,
    ComfyShowcaseJobSettings,
)
from dataforge.modules.review.operations.check_quality import (
    OUTCOME_RULES as CHECK_QUALITY_OUTCOME_RULES,
)
from dataforge.modules.review.operations.check_quality import (
    check_quality_error_message,
    run_check_quality_job,
    validate_check_quality_folder,
)
from dataforge.modules.review.operations.find_duplicates import (
    DEFAULT_THRESHOLD as DEFAULT_DUPLICATE_THRESHOLD,
)
from dataforge.modules.review.operations.find_duplicates import (
    OUTCOME_RULES as FIND_DUPLICATES_OUTCOME_RULES,
)
from dataforge.modules.review.operations.find_duplicates import (
    find_duplicates_error_message,
    run_find_duplicates_job,
    validate_find_duplicates_folder,
)
from dataforge.modules.review.wire import CheckQualityJobSettings, FindDuplicatesJobSettings
from dataforge.platform.files.paths import path_leaf_name
from dataforge.workflows.wire import EmptyJobSettings, WorkflowStep

OUTCOME_RULES: dict[str, OutcomeRules] = {
    "auto_caption": AUTO_CAPTION_OUTCOME_RULES,
    "set_captions": SET_CAPTIONS_OUTCOME_RULES,
    "verify_captions": VERIFY_CAPTIONS_OUTCOME_RULES,
    "check_caption_rules": CHECK_CAPTION_RULES_OUTCOME_RULES,
    "edit_captions": EDIT_CAPTIONS_OUTCOME_RULES,
    "replace_captions": REPLACE_CAPTIONS_OUTCOME_RULES,
    "batch_rename": BATCH_RENAME_OUTCOME_RULES,
    "strip_metadata": STRIP_METADATA_OUTCOME_RULES,
    "find_duplicates": FIND_DUPLICATES_OUTCOME_RULES,
    "check_quality": CHECK_QUALITY_OUTCOME_RULES,
    "backup_captions": BACKUP_OUTCOME_RULES,
    "restore_captions": RESTORE_OUTCOME_RULES,
    "watermark": WATERMARK_OUTCOME_RULES,
    "auto_adjust": AUTO_ADJUST_OUTCOME_RULES,
    "resize": RESIZE_OUTCOME_RULES,
    "split_video": SPLIT_VIDEO_OUTCOME_RULES,
    "trim_video": TRIM_VIDEO_OUTCOME_RULES,
    "comfy_run": COMFY_RUN_OUTCOME_RULES,
    "comfy_showcase": COMFY_SHOWCASE_OUTCOME_RULES,
}


def _folder_only(validate: Callable[[Path], None]) -> Callable[..., None]:
    def validate_folder(folder: Path, **_params: object) -> None:
        validate(folder)

    return validate_folder


def _selected_paths(params: dict[str, object]) -> list[Path] | None:
    selected = params.get("selected_paths")
    return selected if isinstance(selected, list) else None


def _with_selection(
    validate: Callable[[Path, list[Path] | None], None],
) -> Callable[..., None]:
    def validate_selection(folder: Path, **params: object) -> None:
        validate(folder, _selected_paths(params))

    return validate_selection


def _validate_rename_media(folder: Path, **params: object) -> None:
    validate_rename_media_folder(
        folder,
        stem=str(params.get("stem", "")),
        start_number=normalize_start_number(params.get("start_number", 1)),
        selected_paths=_selected_paths(params),
    )


def _validate_replace_captions(folder: Path, **params: object) -> None:
    validate_replace_captions_folder(
        folder,
        mode=str(params.get("mode", DEFAULT_REPLACE_MODE)),
        search=str(params.get("search", "")),
        replacement=str(params.get("replacement", "")),
        use_regex=bool(params.get("use_regex", False)),
        case_sensitive=bool(params.get("case_sensitive", False)),
    )


def _validate_find_duplicates(folder: Path, **params: object) -> None:
    validate_find_duplicates_folder(
        folder,
        threshold=str(params.get("threshold", DEFAULT_DUPLICATE_THRESHOLD)),
    )


def _validate_watermark(folder: Path, **params: object) -> None:
    validate_watermark_folder(
        folder,
        text_enabled=params.get("text_enabled", True) is not False,
        text=str(params.get("text", "")),
        size=str(params.get("size", DEFAULT_WATERMARK_SIZE)),
        opacity=stored_int(params, "opacity") or DEFAULT_WATERMARK_OPACITY,
        position=str(params.get("position", DEFAULT_WATERMARK_POSITION)),
        image_enabled=params.get("image_enabled") is True,
        image_size=str(params.get("image_size", DEFAULT_WATERMARK_IMAGE_SIZE)),
        image_opacity=stored_int(params, "image_opacity") or DEFAULT_WATERMARK_IMAGE_OPACITY,
        image_position=str(params.get("image_position", DEFAULT_WATERMARK_IMAGE_POSITION)),
        selected_paths=_selected_paths(params),
    )


def _comfy_inputs(params: dict[str, object]) -> dict[str, object]:
    inputs = params.get("inputs")
    return {str(name): value for name, value in inputs.items()} if isinstance(inputs, dict) else {}


def _comfy_source(params: dict[str, object]) -> dict[str, object] | None:
    source = params.get("source")
    return source if isinstance(source, dict) else None


def _comfy_mode(params: dict[str, object]) -> ComfyRunMode | None:
    mode = params.get("mode")
    if mode == "edit":
        return "edit"
    return "generate" if mode == "generate" else None


def _comfy_start_path(params: dict[str, object]) -> str | None:
    start_path = params.get("start_path")
    return start_path if isinstance(start_path, str) else None


def _validate_comfy_run(folder: Path, **params: object) -> None:
    validate_comfy_run_folder(
        folder,
        preset=str(params.get("preset", "")),
        prompt_text=str(params.get("prompt_text", "")),
        inputs=_comfy_inputs(params),
        name_prefix=str(params.get("name_prefix", "")),
        source=_comfy_source(params),
        selected_paths=_selected_paths(params),
        edits_only=params.get("edits_only") is True,
        mode=_comfy_mode(params),
        start_path=_comfy_start_path(params),
    )


def _comfy_run_generates(params: dict[str, object]) -> bool:
    return comfy_run_generates(
        str(params.get("preset", "")), _comfy_source(params), _comfy_mode(params)
    )


def _validate_comfy_showcase(folder: Path, **params: object) -> None:
    plan_showcase(folder, **params)


def _comfy_workflow(params: dict[str, object]) -> str | None:
    return str(params.get("preset", "")).strip() or None


def _comfy_run_workflow(params: dict[str, object]) -> str | None:
    source = _comfy_source(params)
    if source is not None:
        return path_leaf_name(str(source.get("path", ""))) or None
    return _comfy_workflow(params)


def _validate_edit_captions(folder: Path, **params: object) -> None:
    validate_edit_captions_folder(folder, instruction=str(params.get("instruction", "")))


def _validate_auto_caption(folder: Path, **params: object) -> None:
    # An Ideogram 4 run captions images alone, so it never sends audio.
    audio = bool(params.get("caption_audio", False)) and params.get("caption_format") != "ideogram"
    validate_auto_caption_folder(folder, caption_audio=audio)


def _placed_sysprompt(params: dict[str, object]) -> frozenset[str]:
    placement = params.get("sysprompt_placement", "off")
    return frozenset() if placement == "off" else frozenset({SYSPROMPT_FILENAME})


LEGACY_SPECS: dict[JobType, JobSpec] = {
    "auto_caption": JobSpec(
        thread_prefix="auto-caption",
        run=run_auto_caption_job,
        failure_message=auto_caption_failure_message,
        validate=_validate_auto_caption,
        instruction_files=lambda _params: frozenset({SYSPROMPT_FILENAME}),
    ),
    "strip_metadata": JobSpec(
        thread_prefix="strip-metadata",
        run=run_strip_metadata_job,
        failure_message=strip_metadata_error_message,
        validate=_folder_only(validate_strip_metadata_folder),
        recover=sweep_strip_leftovers,
    ),
    "set_captions": JobSpec(
        thread_prefix="set-captions",
        run=run_set_captions_job,
        failure_message=set_captions_error_message,
        validate=_folder_only(validate_set_captions_folder),
    ),
    "replace_captions": JobSpec(
        thread_prefix="replace-captions",
        run=run_replace_captions_job,
        failure_message=replace_captions_error_message,
        validate=_validate_replace_captions,
    ),
    "find_duplicates": JobSpec(
        thread_prefix="find-duplicates",
        run=run_find_duplicates_job,
        failure_message=find_duplicates_error_message,
        validate=_validate_find_duplicates,
        local_compute=True,
    ),
    "check_quality": JobSpec(
        thread_prefix="check-quality",
        run=run_check_quality_job,
        failure_message=check_quality_error_message,
        validate=_folder_only(validate_check_quality_folder),
        local_compute=True,
    ),
    "batch_rename": JobSpec(
        thread_prefix="rename-media",
        run=run_rename_media_job,
        failure_message=rename_media_error_message,
        validate=_validate_rename_media,
        recover=restore_interrupted_rename,
    ),
    "backup_captions": JobSpec(
        thread_prefix="backup-captions",
        run=run_backup_captions_job,
        failure_message=backup_captions_error_message,
        validate=_folder_only(validate_backup_captions_folder),
    ),
    "restore_captions": JobSpec(
        thread_prefix="restore-captions",
        run=run_restore_captions_job,
        failure_message=restore_captions_error_message,
        validate=_folder_only(validate_restore_captions_folder),
    ),
    "verify_captions": JobSpec(
        thread_prefix="verify-captions",
        run=run_verify_captions_job,
        failure_message=verify_captions_failure_message,
        validate=_folder_only(validate_verify_captions_folder),
        instruction_files=_placed_sysprompt,
    ),
    "check_caption_rules": JobSpec(
        thread_prefix="check-caption-rules",
        run=run_check_caption_rules_job,
        failure_message=check_caption_rules_error_message,
        validate=_folder_only(validate_check_caption_rules_folder),
        instruction_files=lambda _params: frozenset({CAPTION_RULES_FILENAME}),
    ),
    "edit_captions": JobSpec(
        thread_prefix="edit-captions",
        run=run_edit_captions_job,
        failure_message=edit_captions_failure_message,
        validate=_validate_edit_captions,
        instruction_files=_placed_sysprompt,
    ),
    "watermark": JobSpec(
        thread_prefix="watermark",
        run=run_watermark_job,
        failure_message=watermark_error_message,
        validate=_validate_watermark,
        local_compute=True,
        recover=recover_watermark_folder,
    ),
    "auto_adjust": JobSpec(
        thread_prefix="auto-adjust",
        run=run_auto_adjust_job,
        failure_message=auto_adjust_error_message,
        validate=_with_selection(validate_auto_adjust_folder),
        local_compute=True,
        recover=sweep_edit_temp_files,
    ),
    "resize": JobSpec(
        thread_prefix="resize",
        run=run_resize_job,
        failure_message=resize_error_message,
        validate=_with_selection(validate_resize_folder),
        local_compute=True,
        recover=sweep_edit_temp_files,
    ),
    "split_video": JobSpec(
        thread_prefix="split-video",
        run=run_split_video_job,
        failure_message=split_video_error_message,
        validate=_with_selection(validate_split_video_folder),
        local_compute=True,
        recover=recover_split_video_folder,
    ),
    "trim_video": JobSpec(
        thread_prefix="trim-video",
        run=run_trim_video_job,
        failure_message=trim_video_error_message,
        validate=_with_selection(validate_trim_video_folder),
        local_compute=True,
        recover=sweep_edit_temp_files,
    ),
    "comfy_run": JobSpec(
        thread_prefix="comfy-run",
        run=run_comfy_run_job,
        failure_message=comfy_process_error_message,
        generating_failure_message=comfy_generate_error_message,
        validate=_validate_comfy_run,
        workflow=_comfy_run_workflow,
        generates=_comfy_run_generates,
    ),
    "comfy_showcase": JobSpec(
        thread_prefix="comfy-showcase",
        run=run_comfy_showcase_job,
        failure_message=comfy_showcase_error_message,
        validate=_validate_comfy_showcase,
        workflow=_comfy_workflow,
        generates=lambda _params: True,
    ),
}


def workflow_job_step(
    step: WorkflowStep, selected_paths: list[Path] | None, paths: list[str] | None
) -> JobStep:
    """``selected_paths`` is ``paths`` resolved; the job keeps ``paths`` as requested."""
    return JobStep(
        step.job_type,
        {
            **step.settings.model_dump(),
            "selected_paths": selected_paths,
            # A step runs on files chosen before a generation could make any.
            **({"edits_only": True} if step.job_type == "comfy_run" else {}),
        },
        settings=step.settings.model_dump(mode="json"),
        paths=paths,
        on_failed_files=step.on_failed_files,
        as_step=True,
    )


def _caption_undo(records: UndoRecords) -> UndoOutcome:
    return undo_caption_writes(records)


def _folder_memory[S: BaseModel](
    job_type: str, response_model: type[BaseModel]
) -> SettingsMemory[S]:
    def load(folder_key: str) -> BaseModel:
        return app_operation_settings._STORES[job_type].get(folder_key)

    def save(folder_key: str, settings: S) -> None:
        model = app_operation_settings.JOB_SETTINGS_MODELS[job_type]
        remembered = model.model_validate(settings.model_dump(include=set(model.model_fields)))
        app_operation_settings._STORES[job_type].save(folder_key, remembered)

    return SettingsMemory(
        response=response_model,
        load=load,
        save=save,
        folder_keys=lambda: app_operation_settings._STORES[job_type].folder_keys(),
        forget_folders=lambda: app_operation_settings._STORES[job_type].forget_folders(),
    )


def _comfy_run_memory() -> SettingsMemory[ComfyRunRunSettings]:
    return SettingsMemory(
        response=ComfyRunSettingsResponse,
        load=lambda folder_key: ComfyRunSettingsResponse(
            **get_comfy_run_settings_payload(folder_key)
        ),
        save=lambda folder_key, settings: remember_comfy_run_settings(settings, folder_key),
        folder_keys=lambda: COMFY_FOLDER_STORE.folder_keys(),
        forget_folders=lambda: COMFY_FOLDER_STORE.forget_folders(),
    )


def _edit_captions_sample(
    _ctx: RunContext, scope: Scope, settings: EditCaptionsRunSettings
) -> BaseModel:
    return preview_caption_edits(
        scope.folder,
        selected_paths=scope.files,
        **settings.model_dump(),
    )


def _legacy_params(
    job_type: JobType, ctx: RunContext, scope: Scope, settings: BaseModel
) -> dict[str, object]:
    params: dict[str, object] = (
        dict(ctx.legacy_params)
        if ctx.legacy_params is not None
        else {
            **settings.model_dump(),
            "selected_paths": scope.files,
        }
    )
    if scope.as_step and job_type == "comfy_run":
        params.setdefault("edits_only", True)
    return params


def adapt_legacy_operation[S: BaseModel](
    job_type: JobType,
    *,
    settings: type[S],
    memory: SettingsMemory[S] | None = None,
    step_settings: type[BaseModel] | None = None,
    step_last: bool = False,
    undo: Callable[[UndoRecords], UndoOutcome] | None = None,
    undo_kind: UndoKind = "none",
    needs: ServiceNeed | None = None,
    sample: Callable[[RunContext, Scope, S], BaseModel] | None = None,
    sample_response: type[BaseModel] | None = None,
    sample_mode: SampleMode = "none",
) -> Operation[S]:
    """Wrap one legacy ``JobSpec`` as an :class:`Operation` (temporary bridge until T3.9)."""
    initial_spec = LEGACY_SPECS[job_type]
    rules = OUTCOME_RULES[job_type]

    def plan(_ctx: PlanContext, scope: Scope, _settings: S) -> OperationPlan:
        return OperationPlan()

    def prepare(ctx: RunContext, scope: Scope, typed: S) -> None:
        spec = LEGACY_SPECS[job_type]
        spec.validate(scope.folder, **_legacy_params(job_type, ctx, scope, typed))

    def run(ctx: RunContext, scope: Scope, typed: S, _prepared: object) -> RunResult:
        spec = LEGACY_SPECS[job_type]
        params = _legacy_params(job_type, ctx, scope, typed)

        def record_undo(undo_item: CaptionUndo) -> None:
            ctx.undo_journal(undo_record(undo_item))

        with journal_caption_writes(record_undo):
            raw = spec.run(
                scope.folder,
                on_progress=ctx.on_progress,
                should_cancel=ctx.should_cancel,
                **params,
            )

        raw_stats = raw.get("stats")
        raw_results = raw.get("results")
        return RunResult(
            total=stored_int(raw, "total"),
            processed=stored_int(raw, "processed"),
            stats=dict(raw_stats) if isinstance(raw_stats, dict) else {},
            results=list(raw_results) if isinstance(raw_results, list) else [],
        )

    def verdict(stats: RunStats, generates: bool) -> Verdict:
        spec = LEGACY_SPECS[job_type]
        error = spec.failure(stats, generates)
        if error is not None:
            return Verdict(status="failed", error=error, lets_next_start=False)
        rule_map: dict[str, OutcomeRules] = {job_type: rules}
        clean = finished_cleanly(job_type, "completed", stats, rules=rule_map)
        warning = warning_message(job_type, "completed", stats, rules=rule_map)
        return Verdict(status="completed", warning=warning, lets_next_start=clean)

    def instruction_files(typed: S) -> frozenset[str]:
        spec = LEGACY_SPECS[job_type]
        if spec.instruction_files is None:
            return frozenset()
        return spec.instruction_files(typed.model_dump())

    def generates(typed: S) -> bool:
        spec = LEGACY_SPECS[job_type]
        if spec.generates is None:
            return False
        return spec.generates(typed.model_dump())

    def run_label(typed: S) -> str | None:
        spec = LEGACY_SPECS[job_type]
        if spec.workflow is None:
            return None
        return spec.workflow(typed.model_dump())

    def recover(folder: Path) -> None:
        spec = LEGACY_SPECS[job_type]
        if spec.recover is not None:
            spec.recover(folder)

    return Operation(
        id=job_type,
        label=JOB_TYPE_LABELS[job_type],
        settings=settings,
        plan=plan,
        prepare=prepare,
        run=run,
        verdict=verdict,
        sample=sample,
        sample_response=sample_response,
        sample_mode=sample_mode,
        memory=memory,
        step_settings=step_settings,
        step_last=step_last,
        undo=undo,
        undo_kind=undo_kind,
        needs=needs,
        slot="cpu" if initial_spec.local_compute else None,
        instruction_files=instruction_files,
        generates=generates,
        run_label=run_label,
        recover=recover,
        outcome_rules=rules,
        thread_prefix=initial_spec.thread_prefix,
    )


def build_legacy_operations() -> tuple[Operation[Any], ...]:
    """Build adapted :class:`Operation` definitions for the 18 non-pilot jobs."""
    return (
        adapt_legacy_operation(
            "auto_caption",
            settings=AutoCaptionJobSettings,
            memory=_folder_memory("auto_caption", AutoCaptionJobSettings),
            step_settings=AutoCaptionJobSettings,
            undo=_caption_undo,
            undo_kind="undo",
            needs="vision",
        ),
        adapt_legacy_operation(
            "set_captions",
            settings=SetCaptionsRunSettings,
            memory=_folder_memory("set_captions", SetCaptionsJobSettings),
            step_settings=SetCaptionsRunSettings,
            undo=_caption_undo,
            undo_kind="undo",
        ),
        adapt_legacy_operation(
            "replace_captions",
            settings=ReplaceCaptionsRunSettings,
            memory=_folder_memory("replace_captions", ReplaceCaptionsJobSettings),
            step_settings=ReplaceCaptionsRunSettings,
            undo=_caption_undo,
            undo_kind="undo",
        ),
        adapt_legacy_operation(
            "edit_captions",
            settings=EditCaptionsRunSettings,
            memory=_folder_memory("edit_captions", EditCaptionsJobSettings),
            step_settings=EditCaptionsRunSettings,
            undo=_caption_undo,
            undo_kind="undo",
            needs="vision",
            sample=_edit_captions_sample,
            sample_response=EditCaptionsPreviewResponse,
            sample_mode="manual",
        ),
        adapt_legacy_operation(
            "check_caption_rules",
            settings=EmptyJobSettings,
            step_settings=EmptyJobSettings,
            undo_kind="none",
        ),
        adapt_legacy_operation(
            "verify_captions",
            settings=VerifyCaptionsJobSettings,
            memory=_folder_memory("verify_captions", VerifyCaptionsJobSettings),
            step_settings=VerifyCaptionsJobSettings,
            undo_kind="none",
            needs="vision",
        ),
        adapt_legacy_operation(
            "find_duplicates",
            settings=FindDuplicatesJobSettings,
            memory=_folder_memory("find_duplicates", FindDuplicatesJobSettings),
            step_settings=FindDuplicatesJobSettings,
            undo_kind="none",
        ),
        adapt_legacy_operation(
            "check_quality",
            settings=CheckQualityJobSettings,
            memory=_folder_memory("check_quality", CheckQualityJobSettings),
            step_settings=CheckQualityJobSettings,
            undo_kind="none",
        ),
        adapt_legacy_operation(
            "auto_adjust",
            settings=AutoAdjustRunSettings,
            step_settings=AutoAdjustRunSettings,
            undo_kind="originals",
        ),
        adapt_legacy_operation(
            "resize",
            settings=ResizeRunSettings,
            memory=_folder_memory("resize", ResizeJobSettings),
            step_settings=ResizeRunSettings,
            undo_kind="originals",
        ),
        adapt_legacy_operation(
            "split_video",
            settings=SplitVideoJobSettings,
            memory=_folder_memory("split_video", SplitVideoJobSettings),
            step_settings=SplitVideoJobSettings,
            undo_kind="none",
        ),
        adapt_legacy_operation(
            "watermark",
            settings=WatermarkJobSettings,
            memory=_folder_memory("watermark", WatermarkJobSettings),
            step_settings=WatermarkJobSettings,
            undo_kind="none",
        ),
        adapt_legacy_operation(
            "batch_rename",
            settings=BatchRenameJobSettings,
            memory=_folder_memory("batch_rename", BatchRenameJobSettings),
            step_settings=BatchRenameJobSettings,
            step_last=True,
            undo_kind="irreversible",
        ),
        adapt_legacy_operation(
            "strip_metadata",
            settings=EmptyJobSettings,
            step_settings=EmptyJobSettings,
            undo_kind="irreversible",
        ),
        adapt_legacy_operation(
            "backup_captions",
            settings=BackupCaptionsJobSettings,
            memory=_folder_memory("backup_captions", BackupCaptionsJobSettings),
            step_settings=BackupCaptionsJobSettings,
            undo_kind="none",
        ),
        adapt_legacy_operation(
            "restore_captions",
            settings=EmptyJobSettings,
            step_settings=EmptyJobSettings,
            undo=_caption_undo,
            undo_kind="undo",
        ),
        adapt_legacy_operation(
            "comfy_run",
            settings=ComfyRunRunSettings,
            memory=_comfy_run_memory(),
            step_settings=ComfyEditJobSettings,
            undo_kind="none",
            needs="comfy",
        ),
        adapt_legacy_operation(
            "comfy_showcase",
            settings=ComfyShowcaseJobSettings,
            memory=_folder_memory("comfy_showcase", ComfyShowcaseJobSettings),
            step_settings=None,
            undo_kind="none",
            needs="comfy",
        ),
    )
