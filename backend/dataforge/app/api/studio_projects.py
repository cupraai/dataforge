import logging
from pathlib import Path

from fastapi import APIRouter, HTTPException, Query, Response

from dataforge.app.api.project_errors import project_open_errors, project_write_errors
from dataforge.app.api.resolve import resolve_folder
from dataforge.app.context import ContextDep
from dataforge.assets.project_files import summarize_projects
from dataforge.assets.wire import ProjectSaveResponse
from dataforge.modules.studio.project import (
    STUDIO_PROJECT_INDEX,
    delete_project,
    is_studio_project_file,
    list_projects,
    open_project,
    save_project,
    summarize_project,
)
from dataforge.modules.studio.wire import (
    StudioProjectDocument,
    StudioProjectListResponse,
    StudioProjectSaveRequest,
)
from dataforge.platform.files.paths import normalize_user_path

logger = logging.getLogger(__name__)

router = APIRouter()


def _project_file(path: str) -> Path:
    project = normalize_user_path(path)
    if not is_studio_project_file(project):
        raise HTTPException(status_code=400, detail="Not a Studio project file")
    if not project.is_file():
        raise HTTPException(status_code=404, detail="Project not found")
    return project


@router.get("/studio-projects", response_model=StudioProjectListResponse)
def list_studio_projects(
    context: ContextDep,
    folder: str = Query(..., description="Absolute path to the folder holding the projects"),
) -> StudioProjectListResponse:
    projects = list_projects(resolve_folder(folder))
    STUDIO_PROJECT_INDEX.remember(context.db, (Path(project.path) for project in projects))
    return StudioProjectListResponse(projects=projects)


@router.get("/studio-projects/all", response_model=StudioProjectListResponse)
def list_all_studio_projects(context: ContextDep) -> StudioProjectListResponse:
    """Newest first."""
    known = STUDIO_PROJECT_INDEX.known(context.db)
    return StudioProjectListResponse(projects=summarize_projects(known, summarize_project))


@router.get("/studio-projects/project", response_model=StudioProjectDocument)
def read_studio_project(
    path: str = Query(..., description="Absolute path to a project file"),
) -> StudioProjectDocument:
    project_path = _project_file(path)
    with project_open_errors():
        return open_project(project_path)


@router.put("/studio-projects/project", response_model=ProjectSaveResponse)
def save_studio_project(body: StudioProjectSaveRequest, context: ContextDep) -> ProjectSaveResponse:
    folder = resolve_folder(body.folder)
    path = normalize_user_path(body.path) if body.path else None
    with project_write_errors("saved"):
        saved_path, saved = save_project(
            folder, path, body.base_revision, body.project, changes=context.changes
        )
    try:
        STUDIO_PROJECT_INDEX.remember(context.db, [saved_path])
    except Exception:
        # Indexed again when its folder is listed.
        logger.warning("Could not index %s", saved_path.name, exc_info=True)
    return ProjectSaveResponse(
        path=str(saved_path), revision=saved.revision, updated_at=saved.updated_at
    )


@router.delete("/studio-projects/project", status_code=204)
def delete_studio_project(
    context: ContextDep,
    path: str = Query(..., description="Absolute path to a project file"),
) -> Response:
    project_path = _project_file(path)
    with project_write_errors("deleted"):
        delete_project(project_path.parent, project_path, changes=context.changes)
    STUDIO_PROJECT_INDEX.forget(context.db, project_path)
    return Response(status_code=204)
