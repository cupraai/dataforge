from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

from dataforge.app import operation_settings as automation_settings
from dataforge.app.catalog import AutomationSettingsResponse
from dataforge.app.context import AppContext, ContextDep
from dataforge.app.operation_settings import get_automation_settings
from dataforge.app.ui_settings import get_ui_settings, update_ui_settings
from dataforge.app.wire import (
    GalleryDisplaySettingsUpdate,
    RememberedDataResponse,
    UiSettingsResponse,
    UiSettingsUpdate,
)
from dataforge.library import display_settings as gallery_display_settings
from dataforge.library.display_settings import (
    get_gallery_display_settings,
    update_gallery_display_settings,
)
from dataforge.library.wire import GalleryDisplaySettingsResponse
from dataforge.modules.captions import snippets as saved_snippets
from dataforge.modules.captions.wire import SavedSnippet, SavedSnippetsResponse, SnippetBook

router = APIRouter()


@router.get("/preferences/ui", response_model=UiSettingsResponse)
def read_ui_settings(context: ContextDep) -> UiSettingsResponse:
    return get_ui_settings(context.db)


@router.put("/preferences/ui", response_model=UiSettingsResponse)
def write_ui_settings(body: UiSettingsUpdate, context: ContextDep) -> UiSettingsResponse:
    return update_ui_settings(
        context.db,
        show_automation_specs=body.show_automation_specs,
        theme=body.theme,
        keep_candidate_metadata=body.keep_candidate_metadata,
        jobs_drawer_filters=body.jobs_drawer_filters,
        gallery_cards=body.gallery_cards,
        gallery_snowfall=body.gallery_snowfall,
        editor=body.editor,
        hide_hidden_folders=body.hide_hidden_folders,
        folder_cover=body.folder_cover,
        desktop_notifications=body.desktop_notifications,
        desktop_notification_level=body.desktop_notification_level,
    )


@router.get("/preferences/gallery-display", response_model=GalleryDisplaySettingsResponse)
def read_gallery_display_settings(
    context: ContextDep,
    path: str = Query(..., description="Folder path; its display mode, sort and filters"),
) -> GalleryDisplaySettingsResponse:
    return get_gallery_display_settings(context.db, folder_path=path)


@router.put("/preferences/gallery-display", response_model=GalleryDisplaySettingsResponse)
def write_gallery_display_settings(
    body: GalleryDisplaySettingsUpdate,
    context: ContextDep,
) -> GalleryDisplaySettingsResponse:
    return update_gallery_display_settings(
        context.db,
        mode=body.mode,
        sort=body.sort,
        caption_filter=body.caption_filter,
        media_type_filter=body.media_type_filter,
        file_filter=body.file_filter,
        ranges=body.ranges,
        folder_path=body.folder_path,
    )


@router.get("/preferences/automation", response_model=AutomationSettingsResponse)
def read_automation_settings(
    context: ContextDep,
    path: str = Query(..., description="Folder path; each job's settings are returned for it"),
) -> BaseModel:
    """Settings are stored by the job-start routes."""
    return get_automation_settings(context.db, folder_path=path, catalog=context.catalog)


def _remembered(context: AppContext) -> RememberedDataResponse:
    return RememberedDataResponse(
        job_option_folders=automation_settings.remembered_folder_count(
            context.db, catalog=context.catalog
        ),
        display_mode_folders=gallery_display_settings.remembered_folder_count(context.db),
    )


@router.get("/preferences/remembered", response_model=RememberedDataResponse)
def read_remembered_data(context: ContextDep) -> RememberedDataResponse:
    return _remembered(context)


@router.delete("/preferences/remembered/job-options", response_model=RememberedDataResponse)
def forget_job_options(context: ContextDep) -> RememberedDataResponse:
    automation_settings.forget_folder_settings(context.db, catalog=context.catalog)
    return _remembered(context)


@router.delete("/preferences/remembered/display-modes", response_model=RememberedDataResponse)
def forget_display_modes(context: ContextDep) -> RememberedDataResponse:
    gallery_display_settings.forget_folder_views(context.db)
    return _remembered(context)


@router.get("/preferences/snippets/{book}", response_model=SavedSnippetsResponse)
def read_saved_snippets(book: SnippetBook, context: ContextDep) -> SavedSnippetsResponse:
    return saved_snippets.list_snippets(context.db, book)


@router.put("/preferences/snippets/{book}", response_model=SavedSnippetsResponse)
def save_saved_snippet(
    book: SnippetBook, body: SavedSnippet, context: ContextDep
) -> SavedSnippetsResponse:
    try:
        return saved_snippets.save_snippet(context.db, book, body)
    except saved_snippets.TooManySnippetsError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@router.delete("/preferences/snippets/{book}", response_model=SavedSnippetsResponse)
def delete_saved_snippet(
    book: SnippetBook,
    context: ContextDep,
    name: str = Query(..., description="The saved snippet's name, matched ignoring case"),
) -> SavedSnippetsResponse:
    return saved_snippets.delete_snippet(context.db, book, name)
