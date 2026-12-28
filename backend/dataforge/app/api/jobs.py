from fastapi import APIRouter, Depends, HTTPException, Query

from dataforge.app.api.resolve import job_response, resolve_folder
from dataforge.app.context import AppContext, get_context
from dataforge.engine import store as jobs_store
from dataforge.engine.manager import WorkflowResumeError
from dataforge.engine.wire import (
    JobDeleteResponse,
    JobHistoryStatus,
    JobResponse,
    JobResultsResponse,
    JobsResponse,
    JobType,
    JobUndoResponse,
    WorkflowRunResponse,
)

router = APIRouter()


@router.get("/jobs", response_model=JobsResponse)
def list_jobs(
    limit: int = Query(100, ge=1, le=100, description="Maximum number of jobs to return"),
    offset: int = Query(0, ge=0, description="Matching jobs to skip, for paging"),
    job_type: list[JobType] | None = Query(None, description="Only jobs of these types"),
    status: JobHistoryStatus | None = Query(None, description="Only jobs in this state"),
    folder: str | None = Query(None, description="Only jobs that ran in this folder"),
    context: AppContext = Depends(get_context),
) -> JobsResponse:
    filters = {"job_types": job_type, "status": status, "folder": folder}
    revision = context.engine.snapshot_revision()
    jobs = context.engine.list_jobs(limit=limit, offset=offset, **filters)
    return JobsResponse(
        jobs=[job_response(job, context.catalog) for job in jobs],
        active_count=jobs_store.count_jobs(context.db, status="active"),
        total=jobs_store.count_jobs(context.db, **filters),
        revision=revision,
    )


@router.delete("/jobs", response_model=JobDeleteResponse)
def delete_all_jobs(context: AppContext = Depends(get_context)) -> JobDeleteResponse:
    deleted_count = context.engine.delete_all_jobs()
    return JobDeleteResponse(deleted_count=deleted_count)


@router.get("/jobs/folder-latest", response_model=JobResponse | None)
def read_latest_job_for_folder(
    path: str = Query(..., description="Absolute path to folder"),
    context: AppContext = Depends(get_context),
) -> JobResponse | None:
    folder = resolve_folder(path)
    job = context.engine.get_latest_job_for_folder(str(folder))
    if job is None:
        return None
    return job_response(job, context.catalog)


@router.get("/jobs/{job_id}/results", response_model=JobResultsResponse)
def read_job_results(job_id: str, context: AppContext = Depends(get_context)) -> JobResultsResponse:
    results = context.engine.get_job_results(job_id)
    if results is None:
        raise HTTPException(status_code=404, detail="Job not found")
    return JobResultsResponse(job_id=job_id, results=results)


@router.get("/jobs/{job_id}", response_model=JobResponse)
def read_job(job_id: str, context: AppContext = Depends(get_context)) -> JobResponse:
    job = context.engine.get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Job not found")
    return job_response(job, context.catalog)


@router.post("/jobs/{job_id}/cancel", response_model=JobResponse)
def cancel_job(job_id: str, context: AppContext = Depends(get_context)) -> JobResponse:
    job = context.engine.cancel_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Job not found")
    return job_response(job, context.catalog)


@router.post("/jobs/{job_id}/undo", response_model=JobUndoResponse)
def undo_job(job_id: str, context: AppContext = Depends(get_context)) -> JobUndoResponse:
    """Except captions edited since."""
    result = context.engine.undo_job(job_id)
    if result is None:
        raise HTTPException(status_code=404, detail="Job not found")
    return JobUndoResponse.model_validate(result)


@router.post("/jobs/{job_id}/resume-workflow", response_model=WorkflowRunResponse)
def resume_workflow(job_id: str, context: AppContext = Depends(get_context)) -> WorkflowRunResponse:
    """Runs the step that stopped its workflow again, then the steps after it, on its scope."""
    try:
        jobs = context.engine.resume_workflow(job_id)
    except WorkflowResumeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if jobs is None:
        raise HTTPException(status_code=404, detail="Job not found")
    return WorkflowRunResponse(jobs=[job_response(job, context.catalog) for job in jobs])


@router.delete("/jobs/{job_id}", response_model=JobDeleteResponse)
def delete_job(job_id: str, context: AppContext = Depends(get_context)) -> JobDeleteResponse:
    if not context.engine.delete_job(job_id):
        raise HTTPException(status_code=404, detail="Job not found")
    return JobDeleteResponse(deleted_count=1)
