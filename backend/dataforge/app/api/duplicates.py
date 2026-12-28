from pathlib import Path

from fastapi import APIRouter, HTTPException, Query

from dataforge.app.api.resolve import resolve_folder, resolve_media_file
from dataforge.app.context import ContextDep
from dataforge.assets.claims import MediaBusyError
from dataforge.assets.delete import delete_media_with_sidecars
from dataforge.assets.errors import folder_not_found
from dataforge.assets.scan import scan_folder
from dataforge.assets.wire import MediaDeleteResponse
from dataforge.library.listing import media_items_named
from dataforge.library.wire import DuplicateGroup, DuplicateGroupsResponse, GalleryItem
from dataforge.modules.review.duplicates import (
    delete_duplicate_file,
    group_duplicate_findings,
    stale_duplicate_members,
)
from dataforge.modules.review.wire import (
    DuplicateDismissRequest,
    DuplicateDismissResponse,
    DuplicateResolveRequest,
    DuplicateResolveResponse,
)
from dataforge.platform.files.trash import trash_available

router = APIRouter()


@router.get("/duplicates", response_model=DuplicateGroupsResponse)
def list_duplicates(
    context: ContextDep,
    folder: str = Query(..., description="Absolute path to the folder to report on"),
) -> DuplicateGroupsResponse:
    folder_path = resolve_folder(folder)

    # One scan, so grouping and metadata cannot disagree.
    scan = scan_folder(folder_path)
    if scan is None:
        raise folder_not_found()

    grouped = group_duplicate_findings(scan)
    all_names = {media_path.name for members in grouped.values() for media_path, _ in members}
    listed = (
        [
            GalleryItem(**item)
            for item in media_items_named(scan, all_names, snapshots=context.snapshots)
        ]
        if all_names
        else []
    )
    items_by_name = {item.file.name: (order, item) for order, item in enumerate(listed)}

    groups: list[DuplicateGroup] = []
    for group_id, members in grouped.items():
        resolved = [
            items_by_name[media_path.name]
            for media_path, _finding in members
            if media_path.name in items_by_name
        ]
        resolved.sort(key=lambda pair: pair[0])
        items = [item for _order, item in resolved]
        if len(items) < 2:
            continue

        _first_path, finding = members[0]
        groups.append(
            DuplicateGroup(
                group=group_id,
                max_distance=finding.max_distance,
                threshold=finding.threshold,
                members=items,
            )
        )

    # Largest groups first: deleting there saves the most.
    groups.sort(key=lambda group: (-len(group.members), group.members[0].file.name.lower()))

    return DuplicateGroupsResponse(
        folder=str(folder_path),
        groups=groups,
        stale=[path.name for path in stale_duplicate_members(scan)],
        deletes_to_trash=trash_available(folder_path),
    )


@router.post("/duplicates/resolve", response_model=DuplicateResolveResponse)
def resolve_duplicate_group(
    request: DuplicateResolveRequest, context: ContextDep
) -> DuplicateResolveResponse:
    """And clear the keeper's sidecar."""
    keep_path = resolve_media_file(request.keep)

    if not request.discard:
        raise HTTPException(status_code=400, detail="No files were marked for deletion")

    discard_paths: list[Path] = []
    for raw in request.discard:
        path = resolve_media_file(raw)
        if path == keep_path:
            raise HTTPException(
                status_code=400,
                detail="The file to keep cannot also be marked for deletion",
            )
        discard_paths.append(path)

    deleted: list[str] = []
    failed: list[str] = []
    deletes: list[MediaDeleteResponse] = []
    for path in discard_paths:
        try:
            result = delete_media_with_sidecars(path, changes=context.changes)
        except OSError, MediaBusyError:
            failed.append(path.name)
            continue
        deleted.append(path.name)
        deletes.append(MediaDeleteResponse.model_validate(result))

    # Otherwise two files remain with no finding.
    if not failed:
        try:
            delete_duplicate_file(keep_path, changes=context.changes)
        except OSError as exc:
            raise HTTPException(status_code=500, detail=str(exc)) from exc

    return DuplicateResolveResponse(
        kept=keep_path.name, deleted=deleted, failed=failed, deletes=deletes
    )


@router.post("/duplicates/dismiss", response_model=DuplicateDismissResponse)
def dismiss_duplicate_group(
    request: DuplicateDismissRequest, context: ContextDep
) -> DuplicateDismissResponse:
    """Leaves every file where it is."""
    if len(request.paths) < 2:
        raise HTTPException(status_code=400, detail="A duplicate group needs at least two members")

    paths = [resolve_media_file(raw) for raw in request.paths]

    cleared: list[str] = []
    failed: list[str] = []
    for path in paths:
        try:
            delete_duplicate_file(path, changes=context.changes)
        except OSError:
            failed.append(path.name)
            continue
        cleared.append(path.name)

    return DuplicateDismissResponse(cleared=cleared, failed=failed)
