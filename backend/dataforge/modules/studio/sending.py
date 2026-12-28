"""The text a prompt sends, with each reference named by the tag the model knows it by."""

from __future__ import annotations

from collections.abc import Mapping
from pathlib import Path

from dataforge.assets.probe.dimensions import media_info
from dataforge.assets.probe.video_frames import media_has_audio
from dataforge.modules.generation.operations.generate import load_generation
from dataforge.modules.studio.recipe import (
    plugged_references,
    preset_shape,
    sent_text,
    workflow_of,
)
from dataforge.modules.studio.wire import StudioProject, StudioPrompt, StudioReference
from dataforge.platform.comfy.reference_tags import numbered_tags
from dataforge.platform.comfy.workflows import ComfyWorkflow


def _is_silent(video: Path) -> bool:
    try:
        stat = video.stat()
    except OSError:
        return False
    known = media_info(video, "video", stat.st_mtime_ns, stat.st_size).has_audio
    return (known if known is not None else media_has_audio(video)) is False


def mention_tags(
    workflow: ComfyWorkflow, plugged: Mapping[str, StudioReference], folder: Path
) -> dict[str, str]:
    """By reference id, for the references whose loader the model's prompt can name.

    ``workflow`` may still have the loaders that nothing is plugged into.
    """
    by_node = numbered_tags(
        workflow.prompt,
        {entry.node: entry.kind for entry in workflow.references},
        silent={
            entry.node
            for entry in workflow.references
            if entry.kind == "video"
            and entry.name in plugged
            and _is_silent(folder / plugged[entry.name].file)
        },
        empty={entry.node for entry in workflow.references if entry.name not in plugged},
    )
    tags: dict[str, str] = {}
    for entry in workflow.references:
        if entry.node in by_node and entry.name in plugged:
            tags.setdefault(plugged[entry.name].id, by_node[entry.node])
    return tags


def text_to_send(project: StudioProject, prompt: StudioPrompt, folder: Path) -> str:
    """What rendering the prompt would send now. Raises ``ComfyWorkflowError``."""
    entry = workflow_of(project, prompt)
    workflow = load_generation(entry.preset, None)
    if entry.mentions != "tag":
        return sent_text(project, prompt, {})
    plugged = plugged_references(prompt, preset_shape(workflow), project.references)
    return sent_text(project, prompt, mention_tags(workflow, plugged, folder))
