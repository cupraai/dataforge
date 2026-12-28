from copy import deepcopy
from dataclasses import asdict, replace

from fastapi import APIRouter, Depends, HTTPException, Query

from dataforge.app.context import AppContext, get_context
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
    ComfyPresetReference,
    ComfyPresetsResponse,
    ComfyPresetSummary,
    ComfyPresetTextResponse,
    ComfyShowcaseSet,
    ComfyShowcaseSetsResponse,
    ComfyWorkflowMapRequest,
)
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


@router.get("/automation/comfy-showcase/loras", response_model=ComfyLorasResponse)
def list_comfy_showcase_loras(
    context: AppContext = Depends(get_context),
) -> ComfyLorasResponse:
    """Always a 200: a stopped ComfyUI is just unavailable."""
    return list_comfy_loras(settings=context.settings.effective())


@router.get("/automation/comfy-showcase/sets", response_model=ComfyShowcaseSetsResponse)
def list_comfy_showcase_sets(
    context: AppContext = Depends(get_context),
) -> ComfyShowcaseSetsResponse:
    return showcase_sets.list_showcase_sets(context.db)


@router.put("/automation/comfy-showcase/sets", response_model=ComfyShowcaseSetsResponse)
def save_comfy_showcase_set(
    body: ComfyShowcaseSet,
    context: AppContext = Depends(get_context),
) -> ComfyShowcaseSetsResponse:
    try:
        return showcase_sets.save_showcase_set(context.db, body)
    except showcase_sets.TooManyShowcaseSetsError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@router.delete("/automation/comfy-showcase/sets", response_model=ComfyShowcaseSetsResponse)
def delete_comfy_showcase_set(
    context: AppContext = Depends(get_context),
    name: str = Query(..., description="The set's name, matched ignoring case"),
) -> ComfyShowcaseSetsResponse:
    return showcase_sets.delete_showcase_set(context.db, name)


@router.get("/automation/comfy-process/presets", response_model=ComfyPresetsResponse)
def list_comfy_process_presets(
    context: AppContext = Depends(get_context),
) -> ComfyPresetsResponse:
    """And whether ComfyUI is answering."""
    available = probe_available(context.settings.effective())
    context.service_status.record("comfy", context.settings.effective(), reachable=available)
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
                references=[
                    ComfyPresetReference(name=entry.name, kind=entry.kind, tag=entry.tag)
                    for entry in preset.references
                ],
            )
            for preset in list_comfy_presets()
        ],
        available=available,
        base_url=get_comfy_base_url(context.settings.effective()),
    )


@router.get("/automation/comfy-process/logs", response_model=ComfyLogsResponse)
def get_comfy_process_logs(
    context: AppContext = Depends(get_context),
) -> ComfyLogsResponse:
    """Always a 200: a stopped or too-old ComfyUI is just unavailable."""
    lines = read_log_lines(settings=context.settings.effective())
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
        references={
            entry.node: path_leaf_name(body.references.get(entry.name, "").strip()) or None
            for entry in workflow.references
        },
    )
    return ComfyPresetMapResponse(
        name=workflow.preset,
        branch=None if branch is None else ComfyOutputBranch.model_validate(asdict(branch)),
    )
