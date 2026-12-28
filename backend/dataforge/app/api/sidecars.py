from fastapi import APIRouter

from dataforge.app.api.resolve import resolve_folder
from dataforge.app.context import ContextDep
from dataforge.assets.constants import (
    DUPLICATE_SIDECAR_SUFFIX,
    ISSUE_SIDECAR_SUFFIX,
    QUALITY_SIDECAR_SUFFIX,
)
from dataforge.assets.errors import folder_not_found
from dataforge.assets.scan import FolderScan, scan_folder
from dataforge.library.wire import SidecarDeleteRequest, SidecarDeleteResponse, SidecarKind
from dataforge.modules.captions.files import is_blank_caption_file, resolve_caption_file_name
from dataforge.platform.files.trash import delete_path, trash_available

router = APIRouter()

_SUFFIX_BY_KIND: dict[SidecarKind, str] = {
    "issue": ISSUE_SIDECAR_SUFFIX,
    "duplicate": DUPLICATE_SIDECAR_SUFFIX,
    "quality": QUALITY_SIDECAR_SUFFIX,
}


def _blank_caption_names(scan: FolderScan) -> set[str]:
    """``clip.png`` and ``clip.mp4`` share one."""
    names: set[str] = set()
    for media in scan.media:
        name = resolve_caption_file_name(media.path.stem, lambda candidate: candidate in scan.files)
        if name is not None and is_blank_caption_file(scan.files[name].path):
            names.add(name)
    return names


def _sweep_names(scan: FolderScan, kind: SidecarKind) -> list[str]:
    if kind == "empty_caption":
        names = _blank_caption_names(scan)
    else:
        # Exact case, as `FolderScan.sidecar` and the confirmation count.
        names = {name for name in scan.files if name.endswith(_SUFFIX_BY_KIND[kind])}
    # Lowercased, as `folder_scan` orders.
    return sorted(names, key=lambda name: (name.lower(), name))


@router.post("/sidecars/delete", response_model=SidecarDeleteResponse)
def delete_sidecars(request: SidecarDeleteRequest, context: ContextDep) -> SidecarDeleteResponse:
    """Delete every sidecar of ``kind``; media is untouched."""
    folder_path = resolve_folder(request.folder)

    scan = scan_folder(folder_path)
    if scan is None:
        raise folder_not_found()

    deleted: list[str] = []
    failed: list[str] = []
    recycled = trash_available(folder_path)
    for name in _sweep_names(scan, request.kind):
        try:
            if not delete_path(scan.files[name].path, trash=context.trash):
                recycled = False
        except OSError:
            failed.append(name)
            continue
        deleted.append(name)

    return SidecarDeleteResponse(
        folder=str(folder_path),
        kind=request.kind,
        deleted=deleted,
        failed=failed,
        deletes_to_trash=recycled,
    )
