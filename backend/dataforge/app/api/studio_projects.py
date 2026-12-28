import logging
from pathlib import Path

from fastapi import APIRouter, HTTPException, Query, Response

from dataforge.app.api.project_errors import project_open_errors, project_write_errors
from dataforge.app.api.resolve import resolve_folder
from dataforge.app.context import ContextDep
from dataforge.app.wire import StudioRendersResponse, StudioTake, StudioTakesResponse
from dataforge.assets.wire import ProjectSaveResponse
from dataforge.modules.studio.failures import list_failures
from dataforge.modules.studio.project import (
    STUDIO_PROJECT_INDEX,
    delete_project,
    is_studio_project_file,
    list_projects,
    open_project,
    read_saved_project,
    save_project,
    summarize_studio_projects,
)
from dataforge.modules.studio.render import active_renders, start_renders, stop_renders
from dataforge.modules.studio.takes import read_takes, takes_folder
from dataforge.modules.studio.wire import (
    StudioProjectDocument,
    StudioProjectListResponse,
    StudioProjectSaveRequest,
    StudioRenderRequest,
)
from dataforge.platform.files.paths import normalize_user_path

logger = logging.getLogger(__name__)

router = APIRouter()

PROJECT_PATH_QUERY = Query(..., description="Absolute path to a project file")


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
    projects = list_projects(resolve_folder(folder), context.db)
    STUDIO_PROJECT_INDEX.remember(context.db, (Path(project.path) for project in projects))
    return StudioProjectListResponse(projects=projects)


@router.get("/studio-projects/all", response_model=StudioProjectListResponse)
def list_all_studio_projects(context: ContextDep) -> StudioProjectListResponse:
    """Newest first."""
    known = STUDIO_PROJECT_INDEX.known(context.db)
    return StudioProjectListResponse(projects=summarize_studio_projects(known, context.db))


@router.get("/studio-projects/project", response_model=StudioProjectDocument)
def read_studio_project(
    path: str = PROJECT_PATH_QUERY,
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
    path: str = PROJECT_PATH_QUERY,
) -> Response:
    project_path = _project_file(path)
    with project_write_errors("deleted"):
        delete_project(project_path.parent, project_path, changes=context.changes)
    STUDIO_PROJECT_INDEX.forget(context.db, project_path)
    return Response(status_code=204)


@router.get("/studio-projects/takes", response_model=StudioTakesResponse)
def read_studio_takes(
    context: ContextDep,
    path: str = PROJECT_PATH_QUERY,
) -> StudioTakesResponse:
    """What the prompts have been rendered to, and what is still being rendered."""
    project_path = _project_file(path)
    with project_open_errors():
        project_id = read_saved_project(project_path, claims=context.claims).id
    # Before the files, so a take that lands meanwhile is not taken for one still to come.
    renders = active_renders(project_path, engine=context.engine)
    folder = takes_folder(project_path)
    found = read_takes(project_path, project_id)
    snapshot = context.snapshots.refresh(folder) if found else None
    items = {item["file"]["name"]: item for item in snapshot.items} if snapshot else {}
    return StudioTakesResponse(
        folder=str(folder),
        takes=[
            StudioTake.model_validate({**take.record.model_dump(), "item": items[take.path.name]})
            for take in found
            if take.path.name in items
        ],
        failures=list_failures(context.db, project_id),
        renders=renders,
    )


@router.post("/studio-projects/renders", response_model=StudioRendersResponse)
def start_studio_renders(body: StudioRenderRequest, context: ContextDep) -> StudioRendersResponse:
    """Renders the saved project's prompts; one that is waiting already keeps its place."""
    project_path = _project_file(body.path)
    with project_open_errors():
        renders = start_renders(
            project_path, body.prompt_ids, engine=context.engine, claims=context.claims
        )
    return StudioRendersResponse(renders=renders)


@router.delete("/studio-projects/renders", response_model=StudioRendersResponse)
def stop_studio_renders(
    context: ContextDep,
    path: str = PROJECT_PATH_QUERY,
) -> StudioRendersResponse:
    """Stops the prompt ComfyUI is on and drops the ones in line; finished takes stay."""
    project_path = _project_file(path)
    stop_renders(project_path, engine=context.engine)
    return StudioRendersResponse(renders=active_renders(project_path, engine=context.engine))
