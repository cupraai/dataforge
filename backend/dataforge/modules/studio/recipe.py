"""What a prompt runs with, and whether a take was made with the same.

``workspaces/studio/lib/recipe.ts`` answers this for the project as it is being edited; the cases
in ``scripts/generate_types.py`` hold the two together.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from pathlib import Path

from dataforge.modules.studio.constants import STUDIO_SEED_INPUT, STUDIO_SOURCE_SLOT
from dataforge.modules.studio.wire import (
    StudioProject,
    StudioPrompt,
    StudioRecipe,
    StudioReference,
    StudioTakePrompt,
    StudioTakeRecord,
    StudioTakeReference,
    StudioWorkflow,
)
from dataforge.platform.comfy.workflows import ComfyPreset, ComfyWorkflow
from dataforge.platform.time_format import format_iso_timestamp
from dataforge.platform.wire import ComfyInputValue, ComfyMediaKind

_NUMBERED = re.compile(r"^(.*?\D)\s*(\d+)$")


@dataclass(frozen=True)
class SlotGroup:
    """The loaders of one name, "Image 1" to "Image 9", or one with a role of its own."""

    kind: ComfyMediaKind
    numbered: bool
    loaders: tuple[str, ...]


@dataclass(frozen=True)
class PresetShape:
    """What a preset takes from a prompt."""

    groups: tuple[SlotGroup, ...]
    #: The loaders whose file the model's prompt can name by a tag.
    tagged: frozenset[str]
    #: Each input with the value it was saved with.
    defaults: Mapping[str, ComfyInputValue]


def preset_shape(preset: ComfyPreset | ComfyWorkflow) -> PresetShape:
    """The start file's slot comes first, then the loaders in the preset's order."""
    found: dict[tuple[ComfyMediaKind, str, bool], list[str]] = {}
    tagged: set[str] = set()
    for entry in preset.references:
        match = _NUMBERED.match(entry.name)
        stem = match.group(1) if match else entry.name
        found.setdefault((entry.kind, stem.lower(), match is not None), []).append(entry.name)
        if entry.tag is not None:
            tagged.add(entry.name)
    groups = [
        SlotGroup(kind=kind, numbered=numbered, loaders=tuple(loaders))
        for (kind, _, numbered), loaders in found.items()
    ]
    if preset.source_kind is not None:
        start = SlotGroup(preset.source_kind, numbered=False, loaders=(STUDIO_SOURCE_SLOT,))
        groups.insert(0, start)
    return PresetShape(
        groups=tuple(groups),
        tagged=frozenset(tagged),
        defaults={entry.name: entry.default for entry in preset.custom_inputs},
    )


def plugged_references(
    prompt: StudioPrompt, shape: PresetShape, references: Iterable[StudioReference]
) -> dict[str, StudioReference]:
    """By loader: the prompt's own references, then the ones that join every prompt.

    Those go behind the last one of their kind, or into a gap when that is all there is.
    """
    by_id = {reference.id: reference for reference in references}
    rows: list[list[StudioReference | None]] = []
    for group in shape.groups:
        ids = [prompt.references.get(loader) for loader in group.loaders]
        while ids and ids[-1] is None:
            ids.pop()
        rows.append([by_id.get(entry) if entry is not None else None for entry in ids])

    own = set(prompt.references.values())
    for reference in by_id.values():
        if not reference.in_every_prompt or reference.id in own:
            continue
        for group, row in zip(shape.groups, rows, strict=True):
            if group.kind != reference.kind or not group.numbered:
                continue
            if len(row) < len(group.loaders):
                row.append(reference)
                break
            if None in row:
                row[row.index(None)] = reference
                break

    return {
        loader: reference
        for group, row in zip(shape.groups, rows, strict=True)
        for loader, reference in zip(group.loaders, row, strict=False)
        if reference is not None
    }


def with_mentions(
    text: str,
    references: Iterable[StudioReference],
    say: Callable[[StudioReference, bool], str],
) -> str:
    """``text`` with each ``@name`` replaced; ``say`` learns whether it is the first of its name."""
    by_name = {reference.name.lower(): reference for reference in references}
    if not by_name:
        return text
    # Longer names first, so "@Lamp room" is not read as "@Lamp".
    names = "|".join(re.escape(name) for name in sorted(by_name, key=len, reverse=True))
    seen: set[str] = set()

    def replace(match: re.Match[str]) -> str:
        reference = by_name.get(match.group(1).lower())
        if reference is None:
            return match.group(0)
        first = reference.id not in seen
        seen.add(reference.id)
        return say(reference, first)

    return re.sub(rf"@({names})(?!\w)", replace, text, flags=re.IGNORECASE)


def _described(reference: StudioReference, first: bool) -> str:
    return (first and reference.description.strip()) or reference.name


def _with_shared(text: str, project: StudioProject) -> str:
    return "\n\n".join(part for part in (text.strip(), project.shared_text.strip()) if part)


def sent_text(project: StudioProject, prompt: StudioPrompt, tags: Mapping[str, str]) -> str:
    """What the model reads. ``tags`` are the whole ones, by reference id."""
    text = with_mentions(
        prompt.text,
        project.references,
        lambda reference, first: tags.get(reference.id) or _described(reference, first),
    )
    return _with_shared(text, project)


def caption_text(project: StudioProject, prompt: StudioPrompt) -> str:
    """The prompt in plain words: a tag would mean nothing beside the file."""
    text = with_mentions(prompt.text, project.references, lambda reference, _first: reference.name)
    return _with_shared(text, project)


def prompt_as_written(project: StudioProject, prompt: StudioPrompt) -> StudioTakePrompt:
    names: dict[str, str] = {}

    def note(reference: StudioReference, _first: bool) -> str:
        names[reference.id] = reference.name
        return reference.name

    with_mentions(prompt.text, project.references, note)
    return StudioTakePrompt(text=prompt.text, names=names, references=prompt.references)


def tagged_references(
    workflow: StudioWorkflow, shape: PresetShape, plugged: Mapping[str, StudioReference]
) -> set[str]:
    """The ids that a mention sends as a tag."""
    if workflow.mentions != "tag":
        return set()
    return {reference.id for loader, reference in plugged.items() if loader in shape.tagged}


def _reference_taken(folder: Path, reference: StudioReference) -> StudioTakeReference:
    taken = StudioTakeReference(id=reference.id, name=reference.name, file=reference.file)
    try:
        stat = (folder / reference.file).stat()
    except OSError:
        return taken
    return taken.model_copy(
        update={"size": stat.st_size, "modified_at": format_iso_timestamp(stat.st_mtime)}
    )


def workflow_of(project: StudioProject, prompt: StudioPrompt) -> StudioWorkflow:
    return next(entry for entry in project.workflows if entry.id == prompt.workflow_id)


def recipe_of(
    project: StudioProject, prompt: StudioPrompt, shape: PresetShape, folder: Path
) -> StudioRecipe:
    workflow = workflow_of(project, prompt)
    plugged = plugged_references(prompt, shape, project.references)
    as_tag = tagged_references(workflow, shape, plugged)
    own = {name: value for name, value in prompt.inputs.items() if name in workflow.per_prompt}
    entered = {**workflow.inputs, **own}
    seed = entered.get(STUDIO_SEED_INPUT)
    return StudioRecipe(
        preset=workflow.preset,
        text=with_mentions(
            prompt.text,
            project.references,
            lambda reference, first: (
                f"@{reference.id}" if reference.id in as_tag else _described(reference, first)
            ),
        ).strip(),
        shared_text=project.shared_text.strip(),
        references={
            loader: _reference_taken(folder, reference) for loader, reference in plugged.items()
        },
        inputs={name: entered.get(name, default) for name, default in shape.defaults.items()},
        seed=seed if isinstance(seed, int) and not isinstance(seed, bool) else None,
    )


def _same_file(now: StudioTakeReference, then: StudioTakeReference | None) -> bool:
    if then is None or now.file != then.file:
        return False
    if now.size is None or then.size is None:
        return True
    return now.size == then.size and now.modified_at == then.modified_at


def changed_since(now: StudioRecipe, take: StudioTakeRecord) -> bool:
    """Whether rendering again would differ for a reason other than a new seed."""
    then = take.recipe
    if (now.preset, now.text, now.shared_text) != (then.preset, then.text, then.shared_text):
        return True
    if now.references.keys() != then.references.keys():
        return True
    if not all(
        _same_file(entry, then.references.get(loader)) for loader, entry in now.references.items()
    ):
        return True
    if any(value != then.inputs.get(name, value) for name, value in now.inputs.items()):
        return True
    # Several takes of one render count up from the entered seed.
    return now.seed is not None and now.seed not in (take.seed, then.seed)
