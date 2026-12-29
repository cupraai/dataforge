from __future__ import annotations

import secrets
from collections.abc import Mapping
from dataclasses import replace
from pathlib import Path

import httpx

from dataforge.assets.changes import Changes
from dataforge.assets.numbered_files import NumberedNames
from dataforge.engine.operation import SlotAcquirer
from dataforge.engine.runner import CANCELLED, ProgressCallback, ShouldCancel, StepCallback
from dataforge.modules.generation.constants import COMFY_CAPTION_TOKEN, COMFY_WORKFLOW_EXTENSIONS
from dataforge.modules.generation.generator import (
    LOADABLE_EXTENSIONS,
    PROCESSED_STAT_KEYS,
    SEED_LIMIT,
    GenerationRun,
    Generator,
    caption_text_for,
    name_prefix_for,
    refuse_staging_folder,
    step_listener,
    validate_name_prefix,
)
from dataforge.modules.generation.prompts.extract import load_embedded_generation
from dataforge.modules.generation.references import (
    MEDIA_NOUNS,
    reference_files,
    upload_references,
    without_empty_loaders,
)
from dataforge.platform.comfy.client import (
    COMFY_TRANSFER_TIMEOUT_SECONDS,
    ComfyError,
    open_comfy_client,
    upload_media,
)
from dataforge.platform.comfy.workflows import (
    PROMPT_NODE_TITLE,
    ComfyWorkflow,
    ComfyWorkflowError,
    generation_seed_nodes,
    load_comfy_workflow,
    resolve_custom_inputs,
)
from dataforge.platform.files.paths import normalize_user_path
from dataforge.platform.settings import EffectiveSettings


def _source_file(source: Mapping[str, object]) -> tuple[Path, str]:
    path, node_id = source.get("path"), source.get("node_id")
    if not isinstance(path, str) or not path.strip() or not isinstance(node_id, str) or not node_id:
        raise ValueError("Choose the file and output whose workflow to run.")
    file_path = normalize_user_path(path)
    if not file_path.is_file():
        raise ValueError(
            f"The file {file_path.name} is no longer there, so its workflow cannot run."
        )
    if file_path.suffix.lower() not in COMFY_WORKFLOW_EXTENSIONS:
        raise ValueError(f"{file_path.name} cannot carry a ComfyUI workflow.")
    return file_path, node_id


def load_generation(preset: str, source: Mapping[str, object] | None) -> ComfyWorkflow:
    """Seeded as a generation even when it loads a start file, or every run repeats one."""
    if source is not None:
        if preset.strip():
            raise ValueError("Run either a preset or a file's workflow, not both.")
        workflow = load_embedded_generation(*_source_file(source))
    else:
        workflow = load_comfy_workflow(preset)
    return replace(workflow, seed_nodes=generation_seed_nodes(workflow))


def start_file(workflow: ComfyWorkflow, start_path: str | None) -> Path | None:
    """What the source loader loads; None runs the workflow without it."""
    raw = (start_path or "").strip()
    if not raw:
        return None
    if workflow.input_node is None:
        raise ValueError(
            f'The preset "{workflow.preset}" loads no file, so it takes no start file. Clear it, '
            "or choose a preset with a source loader."
        )
    kind = workflow.source_kind or "image"
    path = normalize_user_path(raw)
    if not path.is_file():
        raise ValueError(f"The start file {path.name} is no longer there.")
    if path.suffix.lower() not in LOADABLE_EXTENSIONS[kind]:
        raise ValueError(
            f"The start file {path.name} is not {MEDIA_NOUNS[kind]}, and the preset "
            f'"{workflow.preset}" loads one.'
        )
    return path


def _load_files(
    client: httpx.Client,
    workflow: ComfyWorkflow,
    start: Path | None,
    references: Mapping[str, Path],
    tag: str,
) -> tuple[ComfyWorkflow, str | None, dict[str, str]]:
    """The workflow each run submits, and ComfyUI's names for the start file and references."""
    run = without_empty_loaders(client, workflow, references, source=start is not None)
    media_ref = None
    if start is not None:
        try:
            media_ref = upload_media(client, start, name=f"{tag}_start{start.suffix.lower()}")
        except ComfyError as exc:
            raise ValueError(f"The start file was not uploaded: {exc}") from exc
    return run, media_ref, upload_references(client, references, tag)


def _default_prefix(preset: str, workflow: ComfyWorkflow, source: object) -> str:
    """The source stem loses the separator ComfyUI ends it with."""
    if source is None:
        return preset
    return workflow.preset.rstrip("_ .") or "generated"


def validate_comfy_generate_folder(
    folder: Path,
    *,
    preset: str = "",
    prompt_text: str = "",
    inputs: Mapping[str, object] | None = None,
    name_prefix: str = "",
    source: Mapping[str, object] | None = None,
    start_path: str | None = None,
    references: Mapping[str, str] | None = None,
) -> ComfyWorkflow:
    """Refuse at queue time what would fail on the first run; does not probe ComfyUI, so
    whether a workflow runs without a file is only known once it runs."""
    refuse_staging_folder(folder)

    try:
        workflow = load_generation(preset, source)
        resolve_custom_inputs(workflow, inputs or {})
    except ComfyWorkflowError as exc:
        # ComfyWorkflowError would escape the route as a 500.
        raise ValueError(str(exc)) from exc

    if prompt_text.strip() and workflow.prompt_node is None:
        raise ValueError(
            f'The preset "{workflow.preset}" has no node titled "{PROMPT_NODE_TITLE}", so there '
            f"is nowhere to put a prompt. Title one in ComfyUI and re-export it, or clear the "
            f"prompt to run the workflow as saved."
        )

    if COMFY_CAPTION_TOKEN in prompt_text:
        raise ValueError(
            f"{COMFY_CAPTION_TOKEN} stands for the caption of each file being edited, so it works "
            f"only in Edit. Remove it from the prompt to generate."
        )

    validate_name_prefix(name_prefix_for(_default_prefix(preset, workflow, source), name_prefix))
    start_file(workflow, start_path)
    reference_files(workflow, references or {})
    return workflow


def seed_for(base: int | None, index: int, has_seed_nodes: bool) -> int | None:
    """A fresh random seed per run, or the entered one counting up."""
    if not has_seed_nodes:
        return None
    if base is None:
        return secrets.randbelow(SEED_LIMIT)
    return (base + index) % SEED_LIMIT


def run_comfy_generate_job(
    folder: Path,
    *,
    on_progress: ProgressCallback | None = None,
    on_step: StepCallback | None = None,
    should_cancel: ShouldCancel | None = None,
    preset: str = "",
    seed: int | None = None,
    prompt_text: str = "",
    inputs: Mapping[str, object] | None = None,
    count: int = 1,
    name_prefix: str = "",
    caption_from_prompt: bool = False,
    source: Mapping[str, object] | None = None,
    start_path: str | None = None,
    references: Mapping[str, str] | None = None,
    acquire_slot: SlotAcquirer | None = None,
    changes: Changes,
    run_id: str | None = None,
    app_settings: EffectiveSettings,
) -> dict[str, object]:
    # The preset or any of its files may have changed while queued.
    workflow = validate_comfy_generate_folder(
        folder,
        preset=preset,
        prompt_text=prompt_text,
        inputs=inputs,
        name_prefix=name_prefix,
        source=source,
        start_path=start_path,
        references=references,
    )
    start = start_file(workflow, start_path)
    files = reference_files(workflow, references or {})
    prompt_text = prompt_text.strip()
    changes.sweep(folder)
    generator = Generator(
        folder,
        workflow,
        names=NumberedNames(
            name_prefix_for(_default_prefix(preset, workflow, source), name_prefix)
        ),
        should_cancel=should_cancel,
        acquire_slot=acquire_slot,
        changes=changes,
        run_id=run_id,
        listen=step_listener(on_step, settings=app_settings),
    )
    custom_values = resolve_custom_inputs(workflow, inputs or {})
    caption_text = caption_text_for(workflow, prompt_text) if caption_from_prompt else None

    stats: dict[str, int] = {"total": count}
    results: list[dict[str, object]] = []

    def report(index: int, done: int) -> None:
        if on_progress:
            on_progress(str(folder), f"Generation {index} of {count}", done, count, dict(stats))

    client = open_comfy_client(COMFY_TRANSFER_TIMEOUT_SECONDS, settings=app_settings)
    try:
        run_workflow, media_ref, reference_refs = _load_files(
            client, workflow, start, files, generator.job_tag
        )
        seeded = bool(run_workflow.seed_nodes)
        for index in range(1, count + 1):
            if should_cancel and should_cancel():
                stats[CANCELLED] = count - index + 1
                break

            report(index, index - 1)
            run_seed = seed_for(seed, index - 1, seeded)
            outcome = generator.attempt(
                client,
                index,
                GenerationRun(
                    prompt_text,
                    custom_values,
                    caption_text,
                    run_seed,
                    media_ref=media_ref,
                    reference_refs=reference_refs,
                    workflow=run_workflow,
                ),
            )
            seed_note = f"Seed {run_seed}" if run_seed is not None else None
            results.extend(generator.success_row(path, [seed_note]) for path in outcome.written)

            if outcome.status == CANCELLED:
                stats[CANCELLED] = count - index + 1
                break
            if outcome.status != "success":
                stats[outcome.status] = stats.get(outcome.status, 0) + 1
                results.append(
                    generator.failure_row(
                        index, f"Generation {index}", outcome.status, outcome.message
                    )
                )
            else:
                stats["success"] = stats.get("success", 0) + 1
            report(index, index)
    finally:
        client.close()

    return {
        "folder": str(folder),
        "total": count,
        "processed": sum(stats.get(key, 0) for key in PROCESSED_STAT_KEYS),
        "stats": stats,
        "results": results,
    }
