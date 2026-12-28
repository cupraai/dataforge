from fastapi import APIRouter, Depends, HTTPException, Query

from dataforge.app.api.resolve import resolve_folder
from dataforge.app.context import AppContext, ContextDep, get_context
from dataforge.assets.folders import (
    FolderExplorerError,
    delete_empty_folder,
    get_home_folder,
    list_child_folders,
    list_folder_roots,
    open_folder_in_file_manager,
    rename_empty_folder,
)
from dataforge.assets.wire import RenameResponse
from dataforge.library.folders import create_subfolder
from dataforge.library.wire import (
    FolderChildrenResponse,
    FolderCreateResponse,
    FolderDeleteResponse,
    FolderFavoritesOrderRequest,
    FolderFavoritesResponse,
    FolderOpenResponse,
    FolderRootsResponse,
    FolderTrashResponse,
)
from dataforge.platform.files.paths import normalize_user_path
from dataforge.platform.files.trash import trash_available

router = APIRouter()


@router.get("/folders/roots", response_model=FolderRootsResponse)
def folder_roots() -> FolderRootsResponse:
    home = get_home_folder()
    return FolderRootsResponse(home=str(home), roots=list_folder_roots())


@router.get("/folders/trash", response_model=FolderTrashResponse)
def folder_trash(
    path: list[str] = Query(..., description="Folders files are deleted from", max_length=100),
) -> FolderTrashResponse:
    """Whether what is deleted there can be brought back."""
    folders = [normalize_user_path(folder) for folder in path]
    return FolderTrashResponse(deletes_to_trash=all(map(trash_available, folders)))


@router.get("/folders/children", response_model=FolderChildrenResponse)
def folder_children(
    path: str = Query(..., description="Absolute path to parent folder"),
) -> FolderChildrenResponse:
    """No media, stats or last-folder side effects."""
    folder = resolve_folder(path)
    return FolderChildrenResponse(folder=str(folder), children=list_child_folders(folder))


@router.get("/folders/favorites", response_model=FolderFavoritesResponse)
def read_folder_favorites(
    context: AppContext = Depends(get_context),
) -> FolderFavoritesResponse:
    return FolderFavoritesResponse(favorites=context.favorites.list_favorites())


@router.post("/folders/favorites", response_model=FolderFavoritesResponse)
def create_folder_favorite(
    path: str = Query(..., description="Absolute path to folder"),
    context: AppContext = Depends(get_context),
) -> FolderFavoritesResponse:
    favorites = context.favorites.add(path)
    return FolderFavoritesResponse(favorites=favorites)


@router.put("/folders/favorites", response_model=FolderFavoritesResponse)
def update_folder_favorite_order(
    request: FolderFavoritesOrderRequest,
    context: AppContext = Depends(get_context),
) -> FolderFavoritesResponse:
    return FolderFavoritesResponse(favorites=context.favorites.reorder(request.paths))


@router.delete("/folders/favorites", response_model=FolderFavoritesResponse)
def delete_folder_favorite(
    path: str = Query(..., description="Absolute path to folder"),
    context: AppContext = Depends(get_context),
) -> FolderFavoritesResponse:
    favorites = context.favorites.remove(path)
    return FolderFavoritesResponse(favorites=favorites)


@router.post("/folders/open", response_model=FolderOpenResponse)
def open_folder_in_explorer(
    path: str = Query(..., description="Absolute path to folder"),
) -> FolderOpenResponse:
    folder = resolve_folder(path)

    try:
        open_folder_in_file_manager(folder)
    except FolderExplorerError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    return FolderOpenResponse(path=str(folder))


@router.post("/folders/create", response_model=FolderCreateResponse)
def create_folder(
    context: ContextDep,
    path: str = Query(..., description="Absolute path to parent folder"),
    name: str = Query(..., description="Name for the new subfolder"),
) -> FolderCreateResponse:
    parent = resolve_folder(path)
    created = create_subfolder(parent, name, snapshots=context.snapshots)
    return FolderCreateResponse.model_validate(created)


@router.post("/folders/delete", response_model=FolderDeleteResponse)
def delete_folder(
    path: str = Query(..., description="Absolute path to an empty folder"),
    context: AppContext = Depends(get_context),
) -> FolderDeleteResponse:
    folder = resolve_folder(path)
    parent, recycled = delete_empty_folder(folder, trash=context.trash)
    # Otherwise a recreated folder would come back as a favorite.
    context.favorites.remove(str(folder))
    return FolderDeleteResponse(
        path=str(folder),
        parent=str(parent),
        deletes_to_trash=recycled,
    )


@router.post("/folders/rename", response_model=RenameResponse)
def rename_folder(
    path: str = Query(..., description="Absolute path to an empty folder"),
    name: str = Query(..., description="New name for the folder"),
    context: AppContext = Depends(get_context),
) -> RenameResponse:
    folder = resolve_folder(path)
    renamed = rename_empty_folder(folder, name)
    context.favorites.rename(str(folder), str(renamed))
    return RenameResponse(source=str(folder), destination=str(renamed))
