from __future__ import annotations

from dataforge.app.wire import (
    DesktopNotificationLevel,
    EditorSettings,
    GalleryCardSettings,
    JobsDialogFilters,
    ThemePreference,
    UiSettingsResponse,
)
from dataforge.assets.wire import FolderCoverOrder
from dataforge.platform.db import Database
from dataforge.platform.preferences import JsonPreference

UI_SETTINGS_KEY = "ui_settings"

_settings: JsonPreference[UiSettingsResponse] = JsonPreference(UI_SETTINGS_KEY, UiSettingsResponse)


def get_ui_settings(db: Database) -> UiSettingsResponse:
    return _settings.get(db)


def update_ui_settings(
    db: Database,
    *,
    show_automation_specs: bool | None = None,
    theme: ThemePreference | None = None,
    keep_candidate_metadata: bool | None = None,
    jobs_drawer_filters: JobsDialogFilters | None = None,
    gallery_cards: GalleryCardSettings | None = None,
    gallery_snowfall: bool | None = None,
    editor: EditorSettings | None = None,
    hide_hidden_folders: bool | None = None,
    folder_cover: FolderCoverOrder | None = None,
    desktop_notifications: bool | None = None,
    desktop_notification_level: DesktopNotificationLevel | None = None,
) -> UiSettingsResponse:
    return _settings.update(
        db,
        show_automation_specs=show_automation_specs,
        theme=theme,
        keep_candidate_metadata=keep_candidate_metadata,
        jobs_drawer_filters=jobs_drawer_filters,
        gallery_cards=gallery_cards,
        gallery_snowfall=gallery_snowfall,
        editor=editor,
        hide_hidden_folders=hide_hidden_folders,
        folder_cover=folder_cover,
        desktop_notifications=desktop_notifications,
        desktop_notification_level=desktop_notification_level,
    )
