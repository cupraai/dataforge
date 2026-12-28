"""Story projects: one file beside the media it refers to."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Callable, Iterable, Mapping
from functools import cache
from pathlib import Path

from dataforge.assets.changes import Changes
from dataforge.assets.claims import ClaimRegistry
from dataforge.assets.constants import STUDIO_PROJECT_SUFFIX
from dataforge.assets.project_files import (
    allocate_project_path,
    delete_project_file,
    first_source_file,
    project_file_stem,
    project_files_in,
    read_project,
    save_project_file,
    summarize_projects,
)
from dataforge.assets.project_index import ProjectIndex
from dataforge.modules.studio.failures import list_failures
from dataforge.modules.studio.recipe import (
    PresetShape,
    changed_since,
    preset_shape,
    recipe_of,
    workflow_of,
)
from dataforge.modules.studio.takes import read_takes, shown_take
from dataforge.modules.studio.wire import (
    StudioProject,
    StudioProjectDocument,
    StudioProjectSummary,
    StudioTakeRecord,
)
from dataforge.platform.comfy.workflows import list_comfy_presets
from dataforge.platform.db import Database

#: The projects of every folder the app has seen.
STUDIO_PROJECT_INDEX = ProjectIndex("studio_projects")


def is_studio_project_file(path: Path) -> bool:
    return path.name.lower().endswith(STUDIO_PROJECT_SUFFIX)


def checked_project_path(folder: Path, path: Path) -> Path:
    if path.parent != folder:
        raise ValueError("A project is saved in the folder of its references")
    if not is_studio_project_file(path):
        raise ValueError("Not a Studio project file")
    return path


def read_saved_project(path: Path, *, claims: ClaimRegistry) -> StudioProject:
    """For reads that go on while the project is edited, as rendering does.

    Takes turns with its saves: Windows refuses to replace a file that is being read.
    """
    with claims.claim([path], "caption", wait_s=5.0):
        try:
            return read_project(path, StudioProject)
        except FileNotFoundError as exc:
            raise ValueError("The project is no longer there") from exc


def open_project(path: Path) -> StudioProjectDocument:
    """Raises ``ValueError`` for a file that is not a valid project, ``OSError`` if unreadable."""
    project = read_project(path, StudioProject)
    return StudioProjectDocument(path=str(path), folder=str(path.parent), project=project)


def save_project(
    folder: Path,
    path: Path | None,
    base_revision: int | None,
    project: StudioProject,
    *,
    changes: Changes,
) -> tuple[Path, StudioProject]:
    """Write the next revision; a project not at ``base_revision`` on disk is refused."""
    return save_project_file(
        folder,
        None if path is None else checked_project_path(folder, path),
        base_revision,
        project,
        allocate=lambda: allocate_project_path(
            folder, project_file_stem(project.name), STUDIO_PROJECT_SUFFIX
        ),
        changes=changes,
    )


def _preset_shapes() -> dict[str, PresetShape]:
    return {preset.name: preset_shape(preset) for preset in list_comfy_presets()}


def _count_to_render(
    path: Path,
    project: StudioProject,
    failed: set[str],
    shapes: Callable[[], Mapping[str, PresetShape]],
) -> int:
    """Prompts whose shown take is missing, out of date, or followed by a failed render."""
    takes: defaultdict[str, list[StudioTakeRecord]] = defaultdict(list)
    for take in read_takes(path, project.id):
        takes[take.record.prompt_id].append(take.record)

    count = 0
    for prompt in project.items:
        if prompt.type != "prompt" or not prompt.text.strip():
            continue
        shown = shown_take(prompt, takes[prompt.id])
        if shown is None or prompt.id in failed:
            count += 1
            continue
        # Without its preset nothing says what the prompt would run with now.
        shape = shapes().get(workflow_of(project, prompt).preset)
        if shape and changed_since(recipe_of(project, prompt, shape, path.parent), shown):
            count += 1
    return count


def _first_picture(folder: Path, project: StudioProject) -> str | None:
    """The first reference that has a picture and is still there."""
    for entry in project.references:
        if entry.kind == "audio":
            continue
        below, _, name = entry.file.rpartition("/")
        if found := first_source_file(folder / below, [name]):
            return found
    return None


def _summarize_project(
    path: Path, db: Database, shapes: Callable[[], Mapping[str, PresetShape]]
) -> StudioProjectSummary | None:
    """None for a project that cannot be read."""
    try:
        project = read_project(path, StudioProject)
    except OSError, ValueError:
        return None
    failed = {failure.prompt_id for failure in list_failures(db, project.id)}
    return StudioProjectSummary(
        path=str(path),
        name=project.name,
        updated_at=project.updated_at,
        thumbnail_path=_first_picture(path.parent, project),
        prompt_count=sum(item.type == "prompt" for item in project.items),
        to_render_count=_count_to_render(path, project, failed, shapes),
    )


def summarize_studio_projects(paths: Iterable[Path], db: Database) -> list[StudioProjectSummary]:
    """Newest first. The presets are only read when a take has to be compared with one."""
    shapes = cache(_preset_shapes)
    return summarize_projects(paths, lambda path: _summarize_project(path, db, shapes))


def list_projects(folder: Path, db: Database) -> list[StudioProjectSummary]:
    return summarize_studio_projects(project_files_in(folder, is_studio_project_file), db)


def delete_project(folder: Path, path: Path, *, changes: Changes) -> None:
    """Only the project's own file; the media it refers to are not touched."""
    delete_project_file(checked_project_path(folder, path), changes=changes)
