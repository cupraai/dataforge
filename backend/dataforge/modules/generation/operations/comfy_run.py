"""Run ComfyUI workflow: edit the scope's files, or make new ones.

Editing runs a preset with a source loader once per file in the scope and stages each result as
a candidate (``comfy_process``). Generating makes ``count`` new numbered files in the folder and
ignores the scope (``comfy_generate``); a source loader then loads one start file, or is left
out. Without a mode the preset decides: a source loader edits. A file's own workflow generates.
"""

from __future__ import annotations

from collections.abc import Mapping
from pathlib import Path

from dataforge.engine.messages import count_stats, plural_message
from dataforge.engine.outcome import DEFAULT_OUTCOME_RULES
from dataforge.engine.runner import ProgressCallback, ShouldCancel
from dataforge.modules.generation.operations.generate import (
    run_comfy_generate_job,
    validate_comfy_generate_folder,
)
from dataforge.modules.generation.operations.process import (
    run_comfy_process_job,
    validate_comfy_process_folder,
)
from dataforge.modules.generation.wire import ComfyRunMode
from dataforge.platform.comfy.workflows import ComfyWorkflowError, load_comfy_workflow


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
        )
        return
    validate_comfy_process_folder(
        folder,
        preset=preset,
        prompt_text=prompt_text,
        inputs=inputs,
        selected_paths=selected_paths,
    )


def run_comfy_run_job(
    folder: Path,
    *,
    on_progress: ProgressCallback | None = None,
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
) -> dict[str, object]:
    # The preset may have changed kind while queued; each half revalidates the rest.
    if _generates_or_refuse(preset, source, mode, edits_only=edits_only):
        return run_comfy_generate_job(
            folder,
            on_progress=on_progress,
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
        )
    return run_comfy_process_job(
        folder,
        on_progress=on_progress,
        should_cancel=should_cancel,
        preset=preset,
        seed=seed,
        prompt_text=prompt_text,
        inputs=inputs,
        overwrite_candidates=overwrite_candidates,
        selected_paths=selected_paths,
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
