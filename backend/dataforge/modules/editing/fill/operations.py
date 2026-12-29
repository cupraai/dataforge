"""Generative fill direct operation; the source is never claimed across the model wait."""

from __future__ import annotations

import logging
import secrets
import shutil
import tempfile
import threading
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import TYPE_CHECKING

from PIL import Image, UnidentifiedImageError

from dataforge.assets.edit_state import original_path_for
from dataforge.engine.direct import DirectPrepared, DirectRunContext
from dataforge.engine.operation import (
    DirectLimits,
    Operation,
    PlanContext,
    Run,
    RunContext,
    RunResult,
    RunStats,
    Scope,
    Verdict,
)
from dataforge.engine.wire import JobStatus, OperationPlan, run_progress_payload
from dataforge.modules.editing.fill.chain import (
    FillAsset,
    FillInputs,
    FillOutputError,
    apply_fill_chain,
    decode_mask,
    file_digest,
    generated_patch,
    prepare_fill_inputs,
    resolve_fill_chain,
    save_result,
    sweep_results,
)
from dataforge.modules.editing.fill.workflow import (
    FillTemplate,
    build_fill_prompt,
    fill_prompt_text,
    load_fill_template,
    with_comfy_file_names,
)
from dataforge.modules.editing.wire import (
    FillOperationStatus,
    ImageFill,
    ImageFillOperationResponse,
    ImageFillRequest,
)
from dataforge.platform.comfy.client import (
    COMFY_TRANSFER_TIMEOUT_SECONDS,
    ComfyDownloadCancelled,
    ComfyError,
    ComfyUnavailableError,
    download_view_to,
    open_comfy_client,
    submit_prompt,
    upload_media,
)
from dataforge.platform.comfy.execution import ComfyRunCancelled, await_output
from dataforge.platform.comfy.progress import StepProgress, watch_step_progress
from dataforge.platform.comfy.sampling_plan import sampling_plan
from dataforge.platform.comfy.settings import get_comfy_image_timeout, get_fill_settings
from dataforge.platform.comfy.workflows import ComfyWorkflowError
from dataforge.platform.imaging.io import load_image_for_edit, refuse_animated_webp

if TYPE_CHECKING:
    from dataforge.engine.manager import JobManager

logger = logging.getLogger(__name__)

IMAGE_FILL_OPERATION_ID = "image_fill"

#: A deeper queue only delays the newest click.
MAX_ACTIVE_FILL_OPERATIONS = 4
#: Remembered for a late poll, oldest forgotten first.
MAX_REMEMBERED_FILL_OPERATIONS = 20

#: Within what a browser number holds exactly.
_SEED_LIMIT = 2**32


@dataclass(frozen=True)
class _PreparedFill:
    media: Path
    template: FillTemplate
    inputs: FillInputs
    fill: ImageFill


_TERMINAL_FILL_STATUSES: frozenset[FillOperationStatus] = frozenset(
    {"succeeded", "failed", "cancelled"}
)

_FILL_TO_JOB_STATUS: dict[FillOperationStatus, JobStatus] = {
    "waiting": "queued",
    "queued": "queued",
    "running": "running",
    "succeeded": "completed",
    "failed": "failed",
    "cancelled": "cancelled",
}


_CLEARED_STEPS: dict[str, None] = {
    "step": None,
    "steps": None,
    "seconds_per_step": None,
    "step_updated_at": None,
    "step_remaining_seconds": None,
}


def _fill_event_progress(state: ImageFillOperationResponse) -> float | None:
    if state.status == "succeeded":
        return 1.0
    if state.status == "running" and state.step is not None and state.steps:
        return min(1.0, max(0.0, state.step / state.steps))
    return None


def _publish_fill_event(
    ctx: RunContext, tab: str | None, state: ImageFillOperationResponse
) -> None:
    if not tab or ctx.events is None or ctx.revisions is None:
        return
    media = Path(state.path)
    ctx.events.publish_to_tabs(
        [tab],
        run_progress_payload(
            kind="fill",
            id=state.id,
            operation=IMAGE_FILL_OPERATION_ID,
            revision=ctx.revisions.next(),
            status=_FILL_TO_JOB_STATUS[state.status],
            folder=str(media.parent),
            target=state.path,
            progress=_fill_event_progress(state),
            error=state.error,
            fill=state.model_dump(),
        ),
    )


def fill_response_from_run(run: Run) -> ImageFillOperationResponse:
    """Convert a direct ``image_fill`` :class:`Run` into its wire response."""
    details = run.details
    if isinstance(details, ImageFillOperationResponse):
        # Preserve terminal details so a lost-race cancel still reports a stored fill.
        if details.status in _TERMINAL_FILL_STATUSES:
            return details
        if run.status == "cancelled":
            return details.model_copy(update={"status": "cancelled", **_CLEARED_STEPS})
        if run.status == "failed":
            return details.model_copy(
                update={"status": "failed", "error": run.error, **_CLEARED_STEPS}
            )
        return details
    status: FillOperationStatus
    if run.status == "queued":
        status = "waiting"
    elif run.status == "running":
        status = "running"
    elif run.status == "completed":
        status = "succeeded"
    elif run.status == "cancelled":
        status = "cancelled"
    else:
        status = "failed"
    return ImageFillOperationResponse(
        id=run.id,
        path=run.target or run.folder,
        status=status,
        preset="quality",
        error=run.error,
    )


def _write_png(image: Image.Image, path: Path) -> None:
    image.save(path, format="PNG", compress_level=1)


def _decoded_output(path: Path) -> Image.Image:
    try:
        with Image.open(path) as opened:
            opened.load()
            return opened.copy()
    except (OSError, UnidentifiedImageError, Image.DecompressionBombError) as error:
        raise FillOutputError(
            f"ComfyUI returned something that is not an image: {error}"
        ) from error


def _format_fill_error(error: BaseException) -> str:
    if isinstance(error, ComfyUnavailableError):
        return f"ComfyUI is not reachable: {error}"
    if isinstance(error, OSError):
        return f"Could not store the result: {error}"
    return str(error) or type(error).__name__


def _generate(
    ctx: RunContext,
    prepared: _PreparedFill,
    work: Path,
    update_status,
    update_step: Callable[[StepProgress], None],
) -> FillAsset:
    should_cancel = ctx.should_cancel
    settings = get_fill_settings(ctx.settings)
    tag = ctx.run_id[:12]

    image_path = work / f"fill_{tag}.png"
    mask_path = work / f"fill_{tag}_mask.png"
    _write_png(prepared.inputs.model_image, image_path)
    _write_png(prepared.inputs.model_mask, mask_path)

    with open_comfy_client(COMFY_TRANSFER_TIMEOUT_SECONDS, settings=ctx.settings) as client:
        settings = with_comfy_file_names(client, prepared.template, settings)
        image_ref = upload_media(client, image_path, name=image_path.name)
        mask_ref = upload_media(client, mask_path, name=mask_path.name)
        prompt = build_fill_prompt(
            prepared.template,
            image_ref=image_ref,
            mask_ref=mask_ref,
            prompt_text=fill_prompt_text(prepared.fill.instruction),
            seed=prepared.fill.seed,
            filename_prefix=f"DataForge/fill/{tag}",
            settings=settings,
        )

        # Hold the shared ComfyUI slot per prompt so fills slip between job files.
        plan = sampling_plan(prompt, output_node=prepared.template.workflow.output_node)
        with ctx.slot("comfy"):
            if should_cancel():
                raise ComfyRunCancelled
            with watch_step_progress(ctx.run_id, update_step, settings=ctx.settings, plan=plan):
                prompt_id = submit_prompt(client, prompt, client_id=ctx.run_id)
                update_status("queued")
                ref = await_output(
                    client,
                    prompt_id,
                    output_node=prepared.template.workflow.output_node,
                    timeout=get_comfy_image_timeout(),
                    should_cancel=should_cancel,
                    on_running=lambda: update_status("running"),
                )
            output_path = work / "output.png"
            download_view_to(client, ref, output_path, should_cancel=should_cancel)

    patch = generated_patch(_decoded_output(output_path), prepared.inputs)
    return FillAsset(fill=prepared.fill, generated=patch, blend=prepared.inputs.blend)


def _image_fill_plan(
    _ctx: PlanContext, _scope: Scope, _settings: ImageFillRequest
) -> OperationPlan:
    return OperationPlan()


def _image_fill_verdict(_stats: RunStats, _generates: bool) -> Verdict:
    return Verdict(status="completed")


def _prepare_image_fill(ctx: RunContext, scope: Scope, request: ImageFillRequest) -> DirectPrepared:
    assert scope.files
    media = scope.files[0]
    refuse_animated_webp(original_path_for(media))
    template = load_fill_template(request.preset)
    active_ids = (
        {run.id for run in ctx.active_runs()} if isinstance(ctx, DirectRunContext) else set()
    )
    sweep_results(active_ids)

    with ctx.claims.claim([media], "fill"):
        source = original_path_for(media)
        image, _ = load_image_for_edit(source)
        digest = file_digest(source)
        chain = resolve_fill_chain(media, request.fills, digest)
        base = apply_fill_chain(image, chain)

    inputs = prepare_fill_inputs(base, decode_mask(request.mask_png, base.size))
    seed = request.seed if request.seed is not None else secrets.randbelow(_SEED_LIMIT)
    geometry = inputs.geometry
    fill = ImageFill(
        id=ctx.run_id,
        parent_id=request.fills[-1].id if request.fills else None,
        source_digest=digest,
        box=geometry.box,
        inference_width=geometry.inference_width,
        inference_height=geometry.inference_height,
        instruction=request.instruction.strip(),
        preset=request.preset,
        seed=seed,
        workflow=template.identity,
        created_at=datetime.now(tz=UTC).isoformat(),
    )
    initial = ImageFillOperationResponse(
        id=ctx.run_id,
        path=str(media),
        status="waiting",
        preset=request.preset,
    )
    return DirectPrepared(
        payload=_PreparedFill(media=media, template=template, inputs=inputs, fill=fill),
        details=initial,
    )


def _run_image_fill(
    ctx: RunContext,
    _scope: Scope,
    request: ImageFillRequest,
    raw_prepared: object,
) -> RunResult:
    assert isinstance(raw_prepared, _PreparedFill)
    prepared = raw_prepared
    current = ImageFillOperationResponse(
        id=ctx.run_id,
        path=str(prepared.media),
        status="waiting",
        preset=request.preset,
    )
    state_lock = threading.Lock()

    def update_status(
        status: FillOperationStatus,
        *,
        error: str | None = None,
        fill: ImageFill | None = None,
    ) -> None:
        nonlocal current
        with state_lock:
            if current.status in _TERMINAL_FILL_STATUSES:
                return
            # A WebSocket step may reach "running" before submit_prompt or the 1s poll returns.
            if status == "queued" and current.status != "waiting":
                return
            if status == "running" and current.status == "running":
                return
            cleared = _CLEARED_STEPS if status in _TERMINAL_FILL_STATUSES else {}
            current = current.model_copy(
                update={"status": status, "error": error, "fill": fill, **cleared}
            )
            if isinstance(ctx, DirectRunContext):
                ctx.update_details(current)
            _publish_fill_event(ctx, ctx.tab, current)

    def update_step(update: StepProgress) -> None:
        nonlocal current
        with state_lock:
            if current.status in _TERMINAL_FILL_STATUSES:
                return
            current = current.model_copy(
                update={
                    "status": "running",
                    "step": update.step,
                    "steps": update.steps,
                    "seconds_per_step": update.seconds_per_step,
                    "step_updated_at": update.updated_at,
                    "step_remaining_seconds": update.remaining_seconds,
                }
            )
            if isinstance(ctx, DirectRunContext):
                ctx.update_details(current)
            _publish_fill_event(ctx, ctx.tab, current)

    work = Path(tempfile.mkdtemp(prefix="dataforge-fill-"))
    try:
        asset = _generate(ctx, prepared, work, update_status, update_step)
        save_result(prepared.media, asset)
    except ComfyRunCancelled, ComfyDownloadCancelled:
        update_status("cancelled")
        raise
    except ComfyUnavailableError as error:
        message = _format_fill_error(error)
        update_status("failed", error=message)
        raise ComfyUnavailableError(message) from error
    except (ComfyError, ComfyWorkflowError, FillOutputError) as error:
        update_status("failed", error=str(error))
        raise
    except OSError as error:
        message = _format_fill_error(error)
        update_status("failed", error=message)
        raise RuntimeError(message) from error
    except Exception as error:
        logger.exception("Fill %s failed", ctx.run_id)
        update_status("failed", error=_format_fill_error(error))
        raise
    finally:
        shutil.rmtree(work, ignore_errors=True)

    # A cancel that lost the race still gets the stored pixels.
    update_status("succeeded", fill=asset.fill)
    return RunResult(total=1, processed=1, stats={"success": 1}, details=current)


IMAGE_FILL_OPERATION: Operation[ImageFillRequest] = Operation(
    id=IMAGE_FILL_OPERATION_ID,
    label="Generative fill",
    settings=ImageFillRequest,
    plan=_image_fill_plan,
    prepare=_prepare_image_fill,
    run=_run_image_fill,
    verdict=_image_fill_verdict,
    direct=DirectLimits(
        active=MAX_ACTIVE_FILL_OPERATIONS,
        per_target=1,
        remembered=MAX_REMEMBERED_FILL_OPERATIONS,
    ),
    thread_prefix="image-fill",
)


def start_fill(
    media: Path,
    request: ImageFillRequest,
    *,
    tab: str | None = None,
    engine: JobManager,
) -> ImageFillOperationResponse:
    """Snapshot the source, plan the crop, and start a direct fill run."""
    run = engine.start_direct(IMAGE_FILL_OPERATION_ID, media, request, tab=tab)
    return fill_response_from_run(run)


def get_fill_operation(
    operation_id: str,
    *,
    engine: JobManager,
) -> ImageFillOperationResponse | None:
    run = engine.get(operation_id)
    if run is None or not run.direct or run.operation != IMAGE_FILL_OPERATION_ID:
        return None
    return fill_response_from_run(run)


def cancel_fill_operation(
    operation_id: str,
    *,
    engine: JobManager,
) -> ImageFillOperationResponse | None:
    """Quiet when it already finished."""
    existing = engine.get(operation_id)
    if existing is None or not existing.direct or existing.operation != IMAGE_FILL_OPERATION_ID:
        return None
    cancelled = engine.cancel(operation_id)
    if cancelled is None:
        return None
    state = fill_response_from_run(cancelled)
    if existing.status == "queued" and cancelled.status == "cancelled" and cancelled.tab:
        media = Path(state.path)
        engine._events.publish_to_tabs(
            [cancelled.tab],
            run_progress_payload(
                kind="fill",
                id=state.id,
                operation=IMAGE_FILL_OPERATION_ID,
                revision=engine._revisions.next(),
                status=_FILL_TO_JOB_STATUS[state.status],
                folder=str(media.parent),
                target=state.path,
                progress=1.0 if state.status == "succeeded" else None,
                error=state.error,
                fill=state.model_dump(),
            ),
        )
    return state
