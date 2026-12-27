"""Generic operation routes: catalog metadata, plan, start, and sample."""

from __future__ import annotations

import threading

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from fastapi.exceptions import RequestValidationError
from pydantic import ValidationError

from dataforge.app.api.resolve import job_response, resolve_folder
from dataforge.app.catalog import catalog_response
from dataforge.app.context import AppContext, get_context
from dataforge.engine.folder_view import ScanFolderView
from dataforge.engine.operation import PlanContext, RunContext, Scope
from dataforge.engine.wire import (
    JobResponse,
    OperationCatalogResponse,
    OperationPlan,
    OperationRequest,
)
from dataforge.platform.files.paths import preference_folder_key

router = APIRouter()

FOLDER_QUERY = Query(..., description="Absolute path to the folder the operation runs on")


def _validated_settings(operation, raw_settings: dict[str, object]):
    try:
        return operation.settings.model_validate(raw_settings)
    except ValidationError as exc:
        raise RequestValidationError(exc.errors()) from exc


@router.get("/operations/catalog", response_model=OperationCatalogResponse)
def read_operation_catalog(
    context: AppContext = Depends(get_context),
) -> OperationCatalogResponse:
    return catalog_response(context.catalog)


@router.post("/operations/{operation_id}/plan", response_model=OperationPlan)
def plan_operation(
    operation_id: str,
    path: str = FOLDER_QUERY,
    body: OperationRequest = OperationRequest(),
    context: AppContext = Depends(get_context),
) -> Response:
    op = context.catalog.maybe_get(operation_id)
    if op is None or op.direct is not None:
        raise HTTPException(status_code=404, detail=f"Unknown operation: {operation_id}")

    validated = _validated_settings(op, body.settings)
    folder = resolve_folder(path)
    folder_view = ScanFolderView(folder)
    try:
        selected_paths = folder_view.resolve_paths(body.paths)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    scope = Scope(folder=folder, files=selected_paths, requested=body.paths)
    plan_ctx = PlanContext(folder_view=folder_view, settings=context.settings.effective())
    plan = op.plan(plan_ctx, scope, validated)
    # Serialize directly via pydantic_core instead of FastAPI's dict round-trip on large plans.
    return Response(content=plan.model_dump_json(), media_type="application/json")


@router.post("/operations/{operation_id}/start", response_model=JobResponse)
def start_operation(
    operation_id: str,
    path: str = FOLDER_QUERY,
    body: OperationRequest = OperationRequest(),
    context: AppContext = Depends(get_context),
) -> JobResponse:
    op = context.catalog.maybe_get(operation_id)
    if op is None or op.direct is not None:
        raise HTTPException(status_code=404, detail=f"Unknown operation: {operation_id}")

    validated = _validated_settings(op, body.settings)
    folder = resolve_folder(path)
    folder_view = ScanFolderView(folder)
    try:
        selected_paths = folder_view.resolve_paths(body.paths)
        scope = Scope(folder=folder, files=selected_paths, requested=body.paths)
        run = context.engine.start(op.id, scope, validated)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    # Only an operation that actually queued is remembered.
    if op.memory is not None:
        op.memory.save(preference_folder_key(str(folder)), validated)

    job = context.engine.get_job(run.id)
    if job is None:
        raise HTTPException(status_code=500, detail="Started job was not recorded")
    return job_response(job)


@router.post("/operations/{operation_id}/sample")
def sample_operation(
    operation_id: str,
    path: str = FOLDER_QUERY,
    body: OperationRequest = OperationRequest(),
    context: AppContext = Depends(get_context),
) -> dict[str, object]:
    op = context.catalog.maybe_get(operation_id)
    if op is None or op.direct is not None:
        raise HTTPException(status_code=404, detail=f"Unknown operation: {operation_id}")
    if op.sample is None:
        raise HTTPException(
            status_code=404, detail=f"Operation {operation_id} has no sample preview"
        )

    validated = _validated_settings(op, body.settings)
    folder = resolve_folder(path)
    folder_view = ScanFolderView(folder)
    try:
        selected_paths = folder_view.resolve_paths(body.paths)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    scope = Scope(folder=folder, files=selected_paths, requested=body.paths)
    cancel_event = threading.Event()
    run_ctx = RunContext(
        run_id="",
        changes=None,
        compute=None,
        settings=context.settings.effective(),
        should_cancel=cancel_event.is_set,
        on_progress=None,
        slot=lambda resource: context.engine.acquire_slot(resource, cancel_event),
        undo_journal=lambda _record: None,
        thinking_recorder=lambda _thinking: None,
        folder_view=folder_view,
    )
    try:
        sampled = op.sample(run_ctx, scope, validated)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return sampled.model_dump(mode="json")
