import asyncio
from pathlib import Path

from fastapi import APIRouter, Query, Response

from dataforge.app.api.resolve import resolve_folder
from dataforge.app.context import AppContext, ContextDep
from dataforge.assets.folders import resolve_initial_folder
from dataforge.assets.wire import FolderCoverOrder
from dataforge.library.contents import (
    build_folder_changes,
    build_folder_counts_response,
    build_folder_response,
    build_subfolder_stats_response,
)
from dataforge.library.wire import (
    FolderChangesResponse,
    FolderCountsResponse,
    FolderResponse,
    SubfolderStatsResponse,
)

router = APIRouter()

JSON_MEDIA_TYPE = "application/json"

TAB_QUERY = Query("", description="Caller's tab id, so this folder is watched for it")


def _folder_payload(context: AppContext, folder: Path, remember_last: bool) -> str:
    # Off the event loop, so a large folder does not stall thumbnails.
    return build_folder_response(
        folder,
        db=context.db,
        changes=context.changes,
        snapshots=context.snapshots,
        remember_last=remember_last,
    ).model_dump_json()


@router.get(
    "/folders/contents",
    response_model=None,
    responses={200: {"model": FolderResponse}},
)
async def read_folder_contents(
    context: ContextDep,
    path: str | None = Query(None, description="Folder to list; defaults to last or home"),
    tab: str = TAB_QUERY,
    prefetch: bool = Query(
        False,
        description="A speculative read: neither watched nor remembered as the last folder",
    ),
) -> Response:
    # Stat blocks for the SMB timeout on a dead network drive.
    folder = await asyncio.to_thread(resolve_initial_folder, path, db=context.db)
    if not prefetch:
        # Keyed off the resolved path because ``path`` may be absent.
        context.watch.touch(tab, str(folder))
    payload = await asyncio.to_thread(_folder_payload, context, folder, not prefetch)
    return Response(content=payload, media_type=JSON_MEDIA_TYPE)


@router.get("/folders/subfolder-stats", response_model=SubfolderStatsResponse)
async def read_subfolder_stats(
    context: ContextDep,
    path: str = Query(..., description="Folder whose child folders should be counted"),
    cover: FolderCoverOrder = Query("oldest", description="Which files each card's mosaic shows"),
) -> SubfolderStatsResponse:
    folder = await asyncio.to_thread(resolve_folder, path)
    return await asyncio.to_thread(
        build_subfolder_stats_response, folder, cover, snapshots=context.snapshots
    )


@router.get("/folders/counts", response_model=FolderCountsResponse)
async def read_folder_counts(
    context: ContextDep,
    path: list[str] = Query(..., description="Folders to count", max_length=100),
) -> FolderCountsResponse:
    return await asyncio.to_thread(build_folder_counts_response, path, snapshots=context.snapshots)


@router.get("/folders/changes", response_model=FolderChangesResponse)
async def read_folder_changes(
    context: ContextDep,
    path: str = Query(..., description="Folder to check"),
    since: int | None = Query(
        None,
        ge=0,
        description="Snapshot revision to diff against; an unknown or stale one answers full",
    ),
    tab: str = TAB_QUERY,
    opened: bool = Query(
        False,
        description="The user opened this folder, so it is the one to start in next time",
    ),
) -> FolderChangesResponse:
    # Long enough for the client to be told it is gone.
    context.watch.touch(tab, path)
    folder = await asyncio.to_thread(resolve_folder, path)
    return await asyncio.to_thread(
        build_folder_changes,
        folder,
        since,
        db=context.db,
        snapshots=context.snapshots,
        remember_last=opened,
    )
