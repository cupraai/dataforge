"""The files a preset's titled loaders take beside the source: checked, uploaded or left out."""

from __future__ import annotations

from collections.abc import Mapping
from pathlib import Path

import httpx

from dataforge.modules.generation.generator import LOADABLE_EXTENSIONS
from dataforge.platform.comfy.client import (
    ComfyError,
    ComfyUnavailableError,
    node_info_reader,
    upload_media,
)
from dataforge.platform.comfy.sourceless import LoaderNeededError, without_loaders
from dataforge.platform.comfy.workflows import CUSTOM_INPUT_TITLE_PREFIX, ComfyWorkflow
from dataforge.platform.files.paths import normalize_user_path
from dataforge.platform.wire import ComfyMediaKind

MEDIA_NOUNS: dict[ComfyMediaKind, str] = {
    "image": "an image",
    "video": "a video",
    "audio": "an audio file",
}


def reference_files(workflow: ComfyWorkflow, chosen: Mapping[str, str]) -> dict[str, Path]:
    """The chosen files by reference name; refuses names the preset has no loader for."""
    by_name = {entry.name: entry for entry in workflow.references}
    files: dict[str, Path] = {}
    for name, raw in chosen.items():
        if not raw.strip():
            continue
        entry = by_name.get(name)
        if entry is None:
            raise ValueError(
                f'The preset "{workflow.preset}" has no loader titled '
                f'"{CUSTOM_INPUT_TITLE_PREFIX}{name}". Re-open the dialog to see its references.'
            )
        path = normalize_user_path(raw)
        if not path.is_file():
            raise ValueError(f"{name}: {path.name} is no longer there.")
        if path.suffix.lower() not in LOADABLE_EXTENSIONS[entry.kind]:
            raise ValueError(
                f"{name}: {path.name} is not {MEDIA_NOUNS[entry.kind]}, and the preset "
                f'"{workflow.preset}" loads one.'
            )
        files[name] = path
    return files


def without_empty_loaders(
    client: httpx.Client,
    workflow: ComfyWorkflow,
    files: Mapping[str, Path],
    *,
    source: bool = True,
    remedy: str = "Choose one.",
) -> ComfyWorkflow:
    """The workflow without the references that have no file, and without its source loader
    unless ``source`` is given; ``remedy`` ends the refusal when it cannot run that way."""
    empty = {
        entry.node: f"{entry.name} has no file"
        for entry in workflow.references
        if entry.name not in files
    }
    if workflow.input_node is not None and not source:
        empty[workflow.input_node] = f"No start {workflow.source_kind or 'image'} was chosen"
    try:
        return without_loaders(workflow, empty, node_info_reader(client))
    except ComfyUnavailableError as exc:
        raise ValueError(f"ComfyUI is not reachable: {exc}") from exc
    except LoaderNeededError as exc:
        raise ValueError(f"{empty[exc.loader]}, and {exc} {remedy}") from exc


def upload_references(client: httpx.Client, files: Mapping[str, Path], tag: str) -> dict[str, str]:
    """ComfyUI's name for each reference's file; one file in two places is sent once."""
    sent: dict[Path, str] = {}
    for number, (name, path) in enumerate(files.items(), start=1):
        if path in sent:
            continue
        try:
            sent[path] = upload_media(
                client, path, name=f"{tag}_ref{number:02d}{path.suffix.lower()}"
            )
        except ComfyError as exc:
            raise ValueError(f"{name} was not uploaded: {exc}") from exc
    return {name: sent[path] for name, path in files.items()}
