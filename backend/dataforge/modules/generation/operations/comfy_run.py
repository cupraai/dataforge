"""Run ComfyUI workflow: edit the scope's files, or make new ones.

Editing runs a preset with a source loader once per file in the scope and stages each result as
a candidate (``comfy_process``). Generating makes ``count`` new numbered files in the folder and
ignores the scope (``comfy_generate``); a source loader then loads one start file, or is left
out. Without a mode the preset decides: a source loader edits. A file's own workflow generates.
"""

from __future__ import annotations

import math
import os
import re
from collections.abc import Mapping
from pathlib import Path

from dataforge.assets.candidate_pairing import candidate_name_for
from dataforge.assets.changes import Changes
from dataforge.assets.constants import STAGING_DIR_NAME
from dataforge.engine.messages import count_stats, plural_message
from dataforge.engine.operation import (
    FolderFile,
    Operation,
    PlanContext,
    PlanOutcome,
    PlanPresetInfo,
    RunContext,
    RunResult,
    RunStats,
    Scope,
    SettingsMemory,
    SlotAcquirer,
    Verdict,
    build_plan,
    make_plan_file_entry,
)
from dataforge.engine.outcome import DEFAULT_OUTCOME_RULES, finished_cleanly, warning_message
from dataforge.engine.runner import ProgressCallback, ShouldCancel, StepCallback
from dataforge.engine.wire import OperationPlan
from dataforge.modules.generation.candidates import staging_dir
from dataforge.modules.generation.constants import COMFY_CAPTION_TOKEN, MAX_COMFY_GENERATE_COUNT
from dataforge.modules.generation.generator import generation_result, validate_plan_prefix
from dataforge.modules.generation.operation_settings import (
    COMFY_FOLDER_STORE,
    get_comfy_run_settings_payload,
    remember_comfy_run_settings,
)
from dataforge.modules.generation.operations.generate import (
    run_comfy_generate_job,
    validate_comfy_generate_folder,
)
from dataforge.modules.generation.operations.process import (
    run_comfy_process_job,
    validate_comfy_process_folder,
)
from dataforge.modules.generation.wire import (
    ComfyEditJobSettings,
    ComfyRunMode,
    ComfyRunRunSettings,
    ComfyRunSettingsResponse,
)
from dataforge.platform.comfy.workflows import ComfyWorkflowError, load_comfy_workflow
from dataforge.platform.files.paths import path_leaf_name
from dataforge.platform.settings import EffectiveSettings


def comfy_run_generates(
    preset: str, source: Mapping[str, object] | None, mode: ComfyRunMode | None = None
) -> bool:
    """Whether the run makes new files; an unreadable preset counts as editing."""
    if mode is not None:
        return mode == "generate"
    if source is not None:
        return True
    try:
        return load_comfy_workflow(preset).generates
    except ComfyWorkflowError:
        return False


def _generates_or_refuse(
    preset: str,
    source: Mapping[str, object] | None,
    mode: ComfyRunMode | None,
    *,
    edits_only: bool,
) -> bool:
    generates = comfy_run_generates(preset, source, mode)
    if source is not None and not generates:
        raise ValueError("A file's own workflow can only make new files, not edit them.")
    if generates and edits_only:
        raise ValueError(
            f'The preset "{preset}" makes new files, so it cannot be a workflow step: the step '
            "runs on files chosen before they exist. Choose a preset that loads a source file."
        )
    return generates


def validate_comfy_run_folder(
    folder: Path,
    *,
    preset: str = "",
    prompt_text: str = "",
    inputs: Mapping[str, object] | None = None,
    name_prefix: str = "",
    source: Mapping[str, object] | None = None,
    selected_paths: list[Path] | None = None,
    edits_only: bool = False,
    mode: ComfyRunMode | None = None,
    start_path: str | None = None,
    references: Mapping[str, str] | None = None,
) -> None:
    """Refuse at queue time what would fail on the first run; does not probe ComfyUI."""
    if _generates_or_refuse(preset, source, mode, edits_only=edits_only):
        validate_comfy_generate_folder(
            folder,
            preset=preset,
            prompt_text=prompt_text,
            inputs=inputs,
            name_prefix=name_prefix,
            source=source,
            start_path=start_path,
            references=references,
        )
        return
    validate_comfy_process_folder(
        folder,
        preset=preset,
        prompt_text=prompt_text,
        inputs=inputs,
        references=references,
        selected_paths=selected_paths,
    )


def run_comfy_run_job(
    folder: Path,
    *,
    on_progress: ProgressCallback | None = None,
    on_step: StepCallback | None = None,
    should_cancel: ShouldCancel | None = None,
    preset: str = "",
    seed: int | None = None,
    prompt_text: str = "",
    inputs: Mapping[str, object] | None = None,
    overwrite_candidates: bool = False,
    count: int = 1,
    name_prefix: str = "",
    caption_from_prompt: bool = False,
    source: Mapping[str, object] | None = None,
    selected_paths: list[Path] | None = None,
    edits_only: bool = False,
    mode: ComfyRunMode | None = None,
    start_path: str | None = None,
    references: Mapping[str, str] | None = None,
    acquire_slot: SlotAcquirer | None = None,
    changes: Changes,
    run_id: str | None = None,
    app_settings: EffectiveSettings,
) -> dict[str, object]:
    # The preset may have changed kind while queued; each half revalidates the rest.
    if _generates_or_refuse(preset, source, mode, edits_only=edits_only):
        return run_comfy_generate_job(
            folder,
            on_progress=on_progress,
            on_step=on_step,
            should_cancel=should_cancel,
            preset=preset,
            seed=seed,
            prompt_text=prompt_text,
            inputs=inputs,
            count=count,
            name_prefix=name_prefix,
            caption_from_prompt=caption_from_prompt,
            source=source,
            start_path=start_path,
            references=references,
            acquire_slot=acquire_slot,
            changes=changes,
            run_id=run_id,
            app_settings=app_settings,
        )
    return run_comfy_process_job(
        folder,
        on_progress=on_progress,
        on_step=on_step,
        should_cancel=should_cancel,
        preset=preset,
        seed=seed,
        prompt_text=prompt_text,
        inputs=inputs,
        references=references,
        overwrite_candidates=overwrite_candidates,
        selected_paths=selected_paths,
        acquire_slot=acquire_slot,
        changes=changes,
        run_id=run_id,
        app_settings=app_settings,
    )


def comfy_process_error_message(stats: dict[str, int]) -> str | None:
    """Read/write failures never reached the graph."""
    comfy_errors = count_stats(stats, "comfy_error")
    read_errors = count_stats(stats, "read_error")
    error_count = count_stats(stats, "comfy_error", "read_error", "write_error", "busy")
    if error_count == 0:
        return None

    if comfy_errors == error_count:
        return plural_message(
            comfy_errors,
            "ComfyUI could not process 1 file. Check that it is running and that the "
            "preset's nodes can read it.",
            "ComfyUI could not process {n} files. Check that it is running and "
            "that the preset's nodes can read them.",
        )
    if read_errors == error_count:
        return plural_message(
            read_errors,
            "1 file could not be read, so it was never sent to ComfyUI.",
            "{n} files could not be read, so they were never sent to ComfyUI.",
        )
    return plural_message(
        error_count,
        "Failed to stage 1 file. The original was not changed.",
        "Failed to stage {n} files. The originals were not changed.",
    )


def comfy_generate_error_message(stats: dict[str, int]) -> str | None:
    """Per run: one run of a batch preset writes several files."""
    comfy_errors = count_stats(stats, "comfy_error")
    error_count = count_stats(stats, "comfy_error", "write_error")
    if error_count == 0:
        return None

    if comfy_errors == error_count:
        return plural_message(
            comfy_errors,
            "ComfyUI could not finish 1 generation. Check that it is running and that the "
            "preset's models are installed.",
            "ComfyUI could not finish {n} generations. Check that it is running and that the "
            "preset's models are installed.",
        )
    return plural_message(
        error_count,
        "1 generation could not be saved. Files already written by it were kept.",
        "{n} generations could not be saved. Files already written by them were kept.",
    )


OUTCOME_RULES = DEFAULT_OUTCOME_RULES

_COMFY_EDIT_OUTCOMES: tuple[PlanOutcome, ...] = (
    PlanOutcome(key="write", tone="run", label=f"Process into {STAGING_DIR_NAME}/", active=True),
    PlanOutcome(key="keep", tone="dim", label="Candidate already waiting"),
    PlanOutcome(key="skip", tone="dim", label="Skip, the preset cannot load it"),
)

_NON_NEGATIVE_INT = re.compile(r"^\d+$")
_SIGNED_INT = re.compile(r"^-?\d+$")


def _seed_is_valid(seed: object) -> bool:
    if seed is None:
        return True
    if isinstance(seed, bool):
        return False
    if isinstance(seed, int):
        return seed >= 0
    if isinstance(seed, str):
        trimmed = seed.strip()
        return not trimmed or _NON_NEGATIVE_INT.match(trimmed) is not None
    return False


def _custom_input_problem(
    preset_info: PlanPresetInfo | None, inputs: Mapping[str, object]
) -> str | None:
    if preset_info is None:
        return None
    for name, kind in preset_info.custom_input_kinds.items():
        if name not in inputs:
            continue
        raw = inputs[name]
        if raw is None or (isinstance(raw, str) and not raw.strip()):
            continue
        if kind == "integer":
            valid = (isinstance(raw, int) and not isinstance(raw, bool)) or (
                isinstance(raw, str) and _SIGNED_INT.match(raw.strip()) is not None
            )
            if not valid:
                return f"{name} must be a whole number."
        elif kind == "number":
            if isinstance(raw, bool):
                valid = False
            elif isinstance(raw, (int, float)):
                valid = math.isfinite(raw)
            elif isinstance(raw, str):
                try:
                    valid = math.isfinite(float(raw.strip()))
                except ValueError:
                    valid = False
            else:
                valid = False
            if not valid:
                return f"{name} must be a number."
    return None


def _comfy_run_plan_state(
    ctx: PlanContext, scope: Scope, settings: ComfyRunRunSettings
) -> tuple[PlanPresetInfo | None, bool, bool, bool]:
    """Return ``(preset_info, embedded, preset_missing, generating)`` for planning."""
    embedded = settings.source is not None
    preset_name = settings.preset.strip()
    preset_info = (
        None if embedded or not preset_name else ctx.services.comfy_presets.get(preset_name)
    )
    preset_missing = not embedded and bool(preset_name) and preset_info is None
    if scope.as_step:
        generating = False
    elif embedded:
        generating = True
    elif settings.mode is not None:
        generating = settings.mode == "generate"
    elif preset_info is not None and preset_info.generates is not None:
        generating = preset_info.generates
    else:
        generating = False
    return preset_info, embedded, preset_missing, generating


def _comfy_run_problem(
    ctx: PlanContext,
    scope: Scope,
    settings: ComfyRunRunSettings,
    *,
    preset_info: PlanPresetInfo | None,
    embedded: bool,
    preset_missing: bool,
    generating: bool,
) -> str | None:
    if not scope.as_step and scope.folder.name.lower() == STAGING_DIR_NAME:
        return f"Cannot run ComfyUI inside a {STAGING_DIR_NAME} folder."
    if not scope.as_step and not ctx.services.is_ready("comfy"):
        return "ComfyUI is not reachable."
    if preset_missing:
        return "Choose an available preset."
    if not embedded and not settings.preset.strip():
        return "Choose a preset."
    if not _seed_is_valid(settings.seed):
        return "Seed must be a whole number of 0 or more."
    input_problem = _custom_input_problem(preset_info, settings.inputs)
    if input_problem is not None:
        return input_problem
    if generating:
        if COMFY_CAPTION_TOKEN in settings.prompt_text and (
            preset_info is None or preset_info.accepts_prompt is not False
        ):
            return (
                f"{COMFY_CAPTION_TOKEN} works only when editing files. Remove it from the prompt."
            )
        if (
            isinstance(settings.count, bool)
            or not isinstance(settings.count, int)
            or settings.count < 1
            or settings.count > MAX_COMFY_GENERATE_COUNT
        ):
            return f"Generations must be 1 to {MAX_COMFY_GENERATE_COUNT}."
        prefix_error = validate_plan_prefix(settings.name_prefix)
        if prefix_error is not None:
            return prefix_error
    return None


def _staged_file_names(folder: Path) -> set[str]:
    names: set[str] = set()
    try:
        with os.scandir(staging_dir(folder)) as entries:
            for entry in entries:
                try:
                    if entry.is_file():
                        names.add(entry.name)
                except OSError:
                    continue
    except OSError:
        return set()
    return names


def _folder_entry_names(folder: Path) -> set[str]:
    try:
        with os.scandir(folder) as entries:
            return {entry.name for entry in entries}
    except OSError:
        return set()


def plan_comfy_run(ctx: PlanContext, scope: Scope, settings: ComfyRunRunSettings) -> OperationPlan:
    """Plan ComfyUI edits or generations without probing ComfyUI synchronously."""
    preset_info, embedded, preset_missing, generating = _comfy_run_plan_state(ctx, scope, settings)
    problem = _comfy_run_problem(
        ctx,
        scope,
        settings,
        preset_info=preset_info,
        embedded=embedded,
        preset_missing=preset_missing,
        generating=generating,
    )
    items = ctx.folder_view.files(scope)

    if generating:
        count = (
            settings.count
            if isinstance(settings.count, int)
            and not isinstance(settings.count, bool)
            and settings.count > 0
            else 0
        )
        file_entries = [
            make_plan_file_entry(item.name, "unused", "Not used by this run") for item in items
        ]
        return OperationPlan.model_construct(
            problem=problem,
            files=file_entries,
            legend=[],
            action_count=count,
            makes=count,
            generates=True,
            verb=None,
            note=None,
        )

    expected_kind = (
        preset_info.source_kind
        if preset_info is not None and preset_info.source_kind is not None
        else "image"
    )
    staged = set() if settings.overwrite_candidates else _staged_file_names(scope.folder)
    folder_names: set[str] = set()
    if staged:
        folder_names = (
            {item.name for item in items}
            if scope.files is None
            else _folder_entry_names(scope.folder)
        )

    def classify(item: FolderFile) -> str:
        if item.media_type != "gif" and item.media_type != expected_kind:
            return "skip"
        if staged and candidate_name_for(item.name, staged, folder_names) is not None:
            return "keep"
        return "write"

    return build_plan(items, _COMFY_EDIT_OUTCOMES, classify, problem=problem)


def _source_dict(settings: ComfyRunRunSettings) -> dict[str, object] | None:
    return settings.source.model_dump() if settings.source is not None else None


def _prepare_comfy_run(_ctx: RunContext, scope: Scope, settings: ComfyRunRunSettings) -> None:
    validate_comfy_run_folder(
        scope.folder,
        preset=settings.preset,
        prompt_text=settings.prompt_text,
        inputs=settings.inputs,
        name_prefix=settings.name_prefix,
        source=_source_dict(settings),
        selected_paths=scope.files,
        edits_only=scope.as_step,
        mode=settings.mode,
        start_path=settings.start_path,
        references=settings.references,
    )


def _run_comfy_run(
    ctx: RunContext,
    scope: Scope,
    settings: ComfyRunRunSettings,
    _prepared: object,
) -> RunResult:
    raw = run_comfy_run_job(
        scope.folder,
        on_progress=ctx.on_progress,
        on_step=ctx.on_step,
        should_cancel=ctx.should_cancel,
        preset=settings.preset,
        seed=settings.seed,
        prompt_text=settings.prompt_text,
        inputs=settings.inputs,
        overwrite_candidates=settings.overwrite_candidates,
        count=settings.count,
        name_prefix=settings.name_prefix,
        caption_from_prompt=settings.caption_from_prompt,
        source=_source_dict(settings),
        selected_paths=scope.files,
        edits_only=scope.as_step,
        mode=settings.mode,
        start_path=settings.start_path,
        references=settings.references,
        acquire_slot=ctx.slot,
        changes=ctx.changes,
        run_id=ctx.run_id,
        app_settings=ctx.settings,
    )
    return generation_result(raw)


def verdict_comfy_run(stats: RunStats, generates: bool) -> Verdict:
    error = comfy_generate_error_message(stats) if generates else comfy_process_error_message(stats)
    if error is not None:
        return Verdict(status="failed", error=error, lets_next_start=False)
    rule_map = {"comfy_run": OUTCOME_RULES}
    clean = finished_cleanly("comfy_run", "completed", stats, rules=rule_map)
    warning = warning_message("comfy_run", "completed", stats, rules=rule_map)
    return Verdict(status="completed", warning=warning, lets_next_start=clean)


def _comfy_run_generates_setting(settings: ComfyRunRunSettings) -> bool:
    return comfy_run_generates(settings.preset, _source_dict(settings), settings.mode)


def _comfy_run_label(settings: ComfyRunRunSettings) -> str | None:
    if settings.source is not None:
        return path_leaf_name(settings.source.path) or None
    return settings.preset.strip() or None


COMFY_RUN_MEMORY: SettingsMemory[ComfyRunRunSettings] = SettingsMemory(
    response=ComfyRunSettingsResponse,
    load=lambda db, folder_key: ComfyRunSettingsResponse(
        **get_comfy_run_settings_payload(db, folder_key)
    ),
    save=lambda db, folder_key, settings: remember_comfy_run_settings(db, settings, folder_key),
    folder_keys=lambda db: COMFY_FOLDER_STORE.folder_keys(db),
    forget_folders=lambda db: COMFY_FOLDER_STORE.forget_folders(db),
)


COMFY_RUN_OPERATION: Operation[ComfyRunRunSettings] = Operation(
    id="comfy_run",
    label="Run ComfyUI workflow",
    settings=ComfyRunRunSettings,
    plan=plan_comfy_run,
    prepare=_prepare_comfy_run,
    run=_run_comfy_run,
    verdict=verdict_comfy_run,
    memory=COMFY_RUN_MEMORY,
    step_settings=ComfyEditJobSettings,
    undo=None,
    undo_kind="none",
    needs="comfy",
    slot=None,
    generates=_comfy_run_generates_setting,
    run_label=_comfy_run_label,
    outcome_rules=OUTCOME_RULES,
    thread_prefix="comfy-run",
)
