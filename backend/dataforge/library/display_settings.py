"""How each folder's gallery is shown: mode, sort and filters, remembered per folder."""

from __future__ import annotations

from typing import cast, get_args

from pydantic import BaseModel, Field

from dataforge.library.constants import (
    DEFAULT_GALLERY_SORT,
    DEFAULT_STARRED_SORT,
    STARRED_VIEW_KEY,
)
from dataforge.library.wire import (
    GalleryCaptionFilter,
    GalleryDisplayMode,
    GalleryDisplaySettingsResponse,
    GalleryFileFilter,
    GalleryMediaTypeFilter,
    GalleryRanges,
    GallerySort,
)
from dataforge.platform.db import Database
from dataforge.platform.files.paths import preference_folder_key
from dataforge.platform.preferences import JsonPreference

GALLERY_DISPLAY_SETTINGS_KEY = "gallery_display_settings"

# PEP 695 aliases: ``get_args`` on the alias itself returns empty and would reject every value.
VALID_MODES = frozenset(get_args(GalleryDisplayMode.__value__))
VALID_SORTS = frozenset(get_args(GallerySort.__value__))
VALID_CAPTION_FILTERS = frozenset(get_args(GalleryCaptionFilter.__value__))
VALID_MEDIA_TYPE_FILTERS = frozenset(get_args(GalleryMediaTypeFilter.__value__))
VALID_FILE_FILTERS = frozenset(get_args(GalleryFileFilter.__value__))
DEFAULT_MODE: GalleryDisplayMode = "large"
DEFAULT_SORT: GallerySort = DEFAULT_GALLERY_SORT
DEFAULT_CAPTION_FILTER: GalleryCaptionFilter = "all"
DEFAULT_MEDIA_TYPE_FILTER: GalleryMediaTypeFilter = "all"
DEFAULT_FILE_FILTER: GalleryFileFilter = "all"
NO_RANGES = GalleryRanges()

__all__ = [
    "GALLERY_DISPLAY_SETTINGS_KEY",
    "forget_folder_views",
    "get_gallery_display_settings",
    "preference_folder_key",
    "remembered_folder_count",
    "update_gallery_display_settings",
]


class GalleryDisplayStoredSettings(BaseModel):
    """Defaults are never stored, or the maps would grow with every folder visited."""

    mode_by_folder: dict[str, GalleryDisplayMode] = Field(default_factory=dict)
    sort_by_folder: dict[str, GallerySort] = Field(default_factory=dict)
    caption_filter_by_folder: dict[str, GalleryCaptionFilter] = Field(default_factory=dict)
    media_type_filter_by_folder: dict[str, GalleryMediaTypeFilter] = Field(default_factory=dict)
    file_filter_by_folder: dict[str, GalleryFileFilter] = Field(default_factory=dict)
    ranges_by_folder: dict[str, GalleryRanges] = Field(default_factory=dict)


_settings: JsonPreference[GalleryDisplayStoredSettings] = JsonPreference(
    GALLERY_DISPLAY_SETTINGS_KEY, GalleryDisplayStoredSettings
)


def _view_key(folder_path: str) -> str:
    """The Starred gallery is no folder, so its key is kept as given."""
    return (
        STARRED_VIEW_KEY if folder_path == STARRED_VIEW_KEY else preference_folder_key(folder_path)
    )


def _default_sort(folder_key: str) -> GallerySort:
    return DEFAULT_STARRED_SORT if folder_key == STARRED_VIEW_KEY else DEFAULT_SORT


def _response_for(
    stored: GalleryDisplayStoredSettings,
    folder_key: str,
) -> GalleryDisplaySettingsResponse:
    return GalleryDisplaySettingsResponse(
        mode=stored.mode_by_folder.get(folder_key, DEFAULT_MODE),
        sort=stored.sort_by_folder.get(folder_key, _default_sort(folder_key)),
        caption_filter=stored.caption_filter_by_folder.get(folder_key, DEFAULT_CAPTION_FILTER),
        media_type_filter=stored.media_type_filter_by_folder.get(
            folder_key, DEFAULT_MEDIA_TYPE_FILTER
        ),
        file_filter=stored.file_filter_by_folder.get(folder_key, DEFAULT_FILE_FILTER),
        ranges=stored.ranges_by_folder.get(folder_key, NO_RANGES),
        folder_path=folder_key,
    )


def get_gallery_display_settings(
    db: Database, *, folder_path: str
) -> GalleryDisplaySettingsResponse:
    return _response_for(_settings.get(db), _view_key(folder_path))


def _remembered[T](
    choices: dict[str, T], folder_key: str, value: T | None, default: T
) -> dict[str, T]:
    """``None`` leaves the folder's entry as it was."""
    updated = dict(choices)
    if value == default:
        updated.pop(folder_key, None)
    elif value is not None:
        updated[folder_key] = value
    return updated


def _known[T: str](value: str | None, valid: frozenset[str]) -> T | None:
    return cast(T, value) if value in valid else None


def update_gallery_display_settings(
    db: Database,
    *,
    mode: str | None = None,
    sort: str | None = None,
    caption_filter: str | None = None,
    media_type_filter: str | None = None,
    file_filter: str | None = None,
    ranges: GalleryRanges | None = None,
    folder_path: str,
) -> GalleryDisplaySettingsResponse:
    """Unknown values are ignored."""
    folder_key = _view_key(folder_path)

    def apply(stored: GalleryDisplayStoredSettings) -> GalleryDisplayStoredSettings:
        return stored.model_copy(
            update={
                "mode_by_folder": _remembered(
                    stored.mode_by_folder,
                    folder_key,
                    _known(mode, VALID_MODES),
                    DEFAULT_MODE,
                ),
                "sort_by_folder": _remembered(
                    stored.sort_by_folder,
                    folder_key,
                    _known(sort, VALID_SORTS),
                    _default_sort(folder_key),
                ),
                "caption_filter_by_folder": _remembered(
                    stored.caption_filter_by_folder,
                    folder_key,
                    _known(caption_filter, VALID_CAPTION_FILTERS),
                    DEFAULT_CAPTION_FILTER,
                ),
                "media_type_filter_by_folder": _remembered(
                    stored.media_type_filter_by_folder,
                    folder_key,
                    _known(media_type_filter, VALID_MEDIA_TYPE_FILTERS),
                    DEFAULT_MEDIA_TYPE_FILTER,
                ),
                "file_filter_by_folder": _remembered(
                    stored.file_filter_by_folder,
                    folder_key,
                    _known(file_filter, VALID_FILE_FILTERS),
                    DEFAULT_FILE_FILTER,
                ),
                "ranges_by_folder": _remembered(
                    stored.ranges_by_folder, folder_key, ranges, NO_RANGES
                ),
            }
        )

    return _response_for(_settings.modify(db, apply), folder_key)


def remembered_folder_count(db: Database) -> int:
    stored = _settings.get(db)
    return len(
        stored.mode_by_folder.keys()
        | stored.sort_by_folder.keys()
        | stored.caption_filter_by_folder.keys()
        | stored.media_type_filter_by_folder.keys()
        | stored.file_filter_by_folder.keys()
        | stored.ranges_by_folder.keys()
    )


def forget_folder_views(db: Database) -> None:
    _settings.update(
        db,
        mode_by_folder={},
        sort_by_folder={},
        caption_filter_by_folder={},
        media_type_filter_by_folder={},
        file_filter_by_folder={},
        ranges_by_folder={},
    )
