from collections.abc import Callable
from functools import partial
from pathlib import Path

from fastapi import APIRouter, HTTPException, Query

from dataforge.app.api._media_helpers import ErrorStatus, _http_error
from dataforge.app.api.resolve import resolve_candidate_media, resolve_candidate_source
from dataforge.app.context import ContextDep
from dataforge.assets.claims import MediaBusyError
from dataforge.modules.generation.candidates import (
    NoCandidateError,
    accept_candidate,
    describe_candidate_state,
    reject_candidate,
)
from dataforge.modules.generation.wire import (
    ComfyCandidateBatchRequest,
    ComfyCandidateBatchResponse,
    ComfyCandidateFailure,
    ComfyCandidateResponse,
    ComfyCandidateStateResponse,
)

router = APIRouter()

_CANDIDATE_ERRORS: dict[type[Exception], ErrorStatus] = {
    NoCandidateError: 404,
    ValueError: 409,
}

# Keyed by the source path, never the staging path.
_CANDIDATE_PATH = Query(..., description="Absolute path to the dataset file, not its candidate")

_DISCARD_EDIT = Query(
    False, description="Recycle the file's edit backup and spec so the candidate becomes the base"
)

_KEEP_METADATA = Query(
    False, description="Give the published file the original's metadata instead of ComfyUI's"
)


@router.get("/media/comfy-candidate", response_model=ComfyCandidateStateResponse)
def read_comfy_candidate(path: str = _CANDIDATE_PATH) -> ComfyCandidateStateResponse:
    return describe_candidate_state(resolve_candidate_media(path))


@router.post("/media/comfy-candidate/accept", response_model=ComfyCandidateResponse)
def accept_comfy_candidate(
    context: ContextDep,
    path: str = _CANDIDATE_PATH,
    discard_edit: bool = _DISCARD_EDIT,
    keep_metadata: bool = _KEEP_METADATA,
) -> ComfyCandidateResponse:
    media = resolve_candidate_media(path)

    try:
        return accept_candidate(
            media,
            discard_edit=discard_edit,
            keep_metadata=keep_metadata,
            changes=context.changes,
        )
    except (NoCandidateError, ValueError, OSError) as exc:
        raise _http_error(exc, _CANDIDATE_ERRORS) from exc


@router.post("/media/comfy-candidate/reject", response_model=ComfyCandidateResponse)
def reject_comfy_candidate(
    context: ContextDep,
    path: str = _CANDIDATE_PATH,
) -> ComfyCandidateResponse:
    media = resolve_candidate_source(path)

    try:
        return reject_candidate(media, changes=context.changes)
    except (NoCandidateError, ValueError, OSError) as exc:
        raise _http_error(exc, _CANDIDATE_ERRORS) from exc


def _settle_candidates(
    paths: list[str],
    resolve: Callable[[str], Path],
    settle: Callable[[Path], ComfyCandidateResponse],
) -> ComfyCandidateBatchResponse:
    settled: list[str] = []
    skipped: list[str] = []
    failed: list[ComfyCandidateFailure] = []

    for raw in paths:
        try:
            media = resolve(raw)
        except HTTPException as exc:
            failed.append(ComfyCandidateFailure(path=raw, detail=str(exc.detail)))
            continue

        try:
            settle(media)
            settled.append(str(media))
        except NoCandidateError:
            skipped.append(str(media))
        except (MediaBusyError, ValueError, OSError) as exc:
            failed.append(ComfyCandidateFailure(path=str(media), detail=str(exc)))

    return ComfyCandidateBatchResponse(settled=settled, skipped=skipped, failed=failed)


@router.post("/media/comfy-candidates/accept", response_model=ComfyCandidateBatchResponse)
def accept_comfy_candidates(
    body: ComfyCandidateBatchRequest,
    context: ContextDep,
) -> ComfyCandidateBatchResponse:
    """Discards unreverted edits."""
    return _settle_candidates(
        body.paths,
        resolve_candidate_media,
        partial(
            accept_candidate,
            discard_edit=True,
            keep_metadata=body.keep_metadata,
            changes=context.changes,
        ),
    )


@router.post("/media/comfy-candidates/reject", response_model=ComfyCandidateBatchResponse)
def reject_comfy_candidates(
    body: ComfyCandidateBatchRequest,
    context: ContextDep,
) -> ComfyCandidateBatchResponse:
    return _settle_candidates(
        body.paths,
        resolve_candidate_source,
        partial(reject_candidate, changes=context.changes),
    )
