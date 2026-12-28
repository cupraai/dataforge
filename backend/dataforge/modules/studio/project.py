"""Story projects: one file beside the media it refers to."""

from __future__ import annotations

from pathlib import Path

from dataforge.assets.changes import Changes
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
from dataforge.modules.studio.wire import (
    StudioProject,
    StudioProjectDocument,
    StudioProjectSummary,
)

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


def summarize_project(path: Path) -> StudioProjectSummary | None:
    """None for a project that cannot be read."""
    try:
        project = read_project(path, StudioProject)
    except OSError, ValueError:
        return None
    pictured = (entry.file for entry in project.references if entry.kind != "audio")
    return StudioProjectSummary(
        path=str(path),
        name=project.name,
        updated_at=project.updated_at,
        thumbnail_path=first_source_file(path.parent, pictured),
        prompt_count=sum(item.type == "prompt" for item in project.items),
    )


def list_projects(folder: Path) -> list[StudioProjectSummary]:
    return summarize_projects(project_files_in(folder, is_studio_project_file), summarize_project)


def delete_project(folder: Path, path: Path, *, changes: Changes) -> None:
    """Only the project's own file; the media it refers to are not touched."""
    delete_project_file(checked_project_path(folder, path), changes=changes)
