from fastapi import APIRouter, Depends, HTTPException, Query

from dataforge.app.api.resolve import job_response, resolve_folder
from dataforge.app.context import AppContext, get_context
from dataforge.engine.operation import Scope
from dataforge.engine.scope import resolve_selected_media
from dataforge.engine.wire import WorkflowRunResponse
from dataforge.workflows import saved as job_workflows
from dataforge.workflows.wire import WorkflowRunRequest, WorkflowSaveRequest, WorkflowsResponse

router = APIRouter()


@router.get("/workflows", response_model=WorkflowsResponse)
def read_workflows(context: AppContext = Depends(get_context)) -> WorkflowsResponse:
    return job_workflows.list_workflows(context.db)


@router.put("/workflows", response_model=WorkflowsResponse)
def save_workflow(
    body: WorkflowSaveRequest,
    context: AppContext = Depends(get_context),
) -> WorkflowsResponse:
    try:
        return job_workflows.save_workflow(
            context.db, body.workflow, body.previous_name, catalog=context.catalog
        )
    except job_workflows.WorkflowNameTakenError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    except (job_workflows.TooManyWorkflowsError, job_workflows.WorkflowValidationError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@router.delete("/workflows", response_model=WorkflowsResponse)
def delete_workflow(
    context: AppContext = Depends(get_context),
    name: str = Query(..., description="The workflow's name, matched ignoring case"),
) -> WorkflowsResponse:
    return job_workflows.delete_workflow(context.db, name)


@router.post("/workflows/run", response_model=WorkflowRunResponse)
def run_workflow(
    body: WorkflowRunRequest,
    path: str = Query(..., description="Absolute path to the folder the workflow runs on"),
    context: AppContext = Depends(get_context),
) -> WorkflowRunResponse:
    """Remembered dialog settings are left alone."""
    workflow = job_workflows.find_workflow(context.db, body.name)
    if workflow is None:
        raise HTTPException(status_code=404, detail=f'No workflow named "{body.name}"')

    folder = resolve_folder(path)
    try:
        selected_paths = resolve_selected_media(folder, body.paths)
        scope = Scope(folder=folder, files=selected_paths, requested=body.paths)
        steps = [(step.job_type, step.settings, step.on_failed_files) for step in workflow.steps]
        runs = context.engine.start_chain(folder, steps, workflow.name, scope=scope)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    jobs = [context.engine.get_job(run.id) for run in runs]
    return WorkflowRunResponse(
        jobs=[job_response(job, context.catalog) for job in jobs if job is not None]
    )
