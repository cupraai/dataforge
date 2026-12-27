from typing import Annotated, Literal

from pydantic import BaseModel, Field

from dataforge.app.constants import DEFAULT_GALLERY_CARD_ACTIONS
from dataforge.assets.wire import FolderCoverOrder, StarsEvent
from dataforge.engine.wire import (
    JobEvent,
    JobHistoryStatus,
    JobsRemovedEvent,
    JobType,
    NotificationEvent,
)
from dataforge.library.wire import (
    BatchRenameJobSettings,
    FolderEvent,
    GalleryDisplayMode,
    GalleryRanges,
)
from dataforge.modules.captions.wire import (
    AutoCaptionJobSettings,
    BackupCaptionsJobSettings,
    EditCaptionsJobSettings,
    ReplaceCaptionsJobSettings,
    SetCaptionsJobSettings,
    VerifyCaptionsJobSettings,
)
from dataforge.modules.editing.wire import (
    AudioEditEvent,
    ResizeJobSettings,
    SplitVideoJobSettings,
    TrimVideoJobSettings,
    VideoEditEvent,
    WatermarkJobSettings,
)
from dataforge.modules.generation.wire import (
    ComfyEmbeddedSource,
    ComfyGenerateOutputSettings,
    ComfyPresetsEvent,
    ComfyRunJobSettings,
    ComfyRunPresetSettings,
    ComfyShowcaseJobSettings,
)
from dataforge.modules.review.wire import CheckQualityJobSettings, FindDuplicatesJobSettings
from dataforge.modules.timeline.wire import VideoProjectExportEvent
from dataforge.modules.training.wire import ExternalJobsEvent
from dataforge.platform.wire import FfmpegSource, HeartbeatEvent, ResyncEvent


class HealthResponse(BaseModel):
    status: str = "ok"


type ThemePreference = Literal["system", "light", "dark"]

#: Which notification variants reach the desktop: everything, warnings and errors, or errors.
type DesktopNotificationLevel = Literal["all", "warnings", "errors"]


class JobsDialogFilters(BaseModel):
    #: Empty means every type.
    job_types: list[JobType] = Field(default_factory=list)
    status: JobHistoryStatus | Literal["all"] = "all"
    folder: Literal["all", "current"] = "all"


# 0 hides the caption and its status pill.
#: Badges over card media: icon and label, icon only, or none.
type CardBadgeMode = Literal["full", "compact", "hidden"]

type GalleryCardAction = Literal[
    "star",
    "open",
    "open_in_video_editor",
    "open_in_image_preview",
    "edit",
    "save_frame",
    "copy_caption",
    "copy_file",
    "move_file",
    "rename_file",
    "resolve_issue",
    "review_candidate",
    "resolve_duplicate",
    "review_quality",
    "delete",
]


class GalleryCardSettings(BaseModel):
    #: 0 leaves the caption off the cards.
    caption_lines: int = Field(3, ge=0, le=8)
    #: Shown beside the file name.
    megapixels: bool = True
    aspect_ratio: bool = False
    list_caption_preview: bool = True
    badges: CardBadgeMode = "compact"
    #: Empty leaves a card without its actions bar, except Open while selecting.
    card_actions: list[GalleryCardAction] = Field(
        default_factory=lambda: list[GalleryCardAction](DEFAULT_GALLERY_CARD_ACTIONS)
    )


# Languages browsers commonly ship spelling dictionaries for.
type SpellcheckLanguage = Literal[
    "en-US",
    "en-GB",
    "de",
    "fr",
    "es",
    "it",
    "pt",
    "nl",
    "pl",
    "sv",
    "da",
    "nb",
    "fi",
    "cs",
    "ru",
    "uk",
    "tr",
]


class EditorSettings(BaseModel):
    line_wrap: bool = True
    line_numbers: bool = False
    #: Caption editor only.
    caption_spellcheck: bool = True
    caption_spellcheck_language: SpellcheckLanguage = "en-US"
    #: Caption editor only; Ctrl+Space still asks for suggestions when off.
    caption_suggestions: bool = True
    #: Draws an Ideogram JSON caption's bounding boxes over its image.
    show_ideogram_boxes: bool = True


class UiSettingsResponse(BaseModel):
    show_automation_specs: bool = False
    theme: ThemePreference = "system"
    #: On by default: accepting a ComfyUI candidate would otherwise lose the original's metadata.
    keep_candidate_metadata: bool = True
    jobs_drawer_filters: JobsDialogFilters = Field(default_factory=JobsDialogFilters)
    gallery_cards: GalleryCardSettings = Field(default_factory=GalleryCardSettings)
    #: Pixel snow behind the gallery.
    gallery_snowfall: bool = True
    editor: EditorSettings = Field(default_factory=EditorSettings)
    #: Leaves dot folders and folders the system marks hidden out of every folder list.
    hide_hidden_folders: bool = False
    folder_cover: FolderCoverOrder = "newest"
    #: Off until the user allows them: browsers only ask for notification permission on a click.
    desktop_notifications: bool = False
    desktop_notification_level: DesktopNotificationLevel = "all"


class UiSettingsUpdate(BaseModel):
    show_automation_specs: bool | None = None
    theme: ThemePreference | None = None
    keep_candidate_metadata: bool | None = None
    jobs_drawer_filters: JobsDialogFilters | None = None
    gallery_cards: GalleryCardSettings | None = None
    gallery_snowfall: bool | None = None
    editor: EditorSettings | None = None
    hide_hidden_folders: bool | None = None
    folder_cover: FolderCoverOrder | None = None
    desktop_notifications: bool | None = None
    desktop_notification_level: DesktopNotificationLevel | None = None


type ProbedService = Literal["vision", "comfy", "ai_toolkit", "fizgig"]


class ServiceProbeRequest(BaseModel):
    """``api_key`` is only read for the vision server; omitted, the key in force is used."""

    service: ProbedService
    base_url: str
    api_key: str | None = None


class ServiceProbeResponse(BaseModel):
    reachable: bool
    detail: str | None = None
    models: list[str] = Field(default_factory=list)


class RememberedDataResponse(BaseModel):
    job_option_folders: int
    display_mode_folders: int


class AboutResponse(BaseModel):
    version: str
    python_version: str
    platform: str
    ffmpeg_path: str | None = None
    ffmpeg_source: FfmpegSource | None = None
    env_file: str | None = None
    database_path: str
    thumbnail_cache_dir: str
    workflows_dir: str
    watermark_image_path: str


class GalleryDisplaySettingsUpdate(BaseModel):
    mode: GalleryDisplayMode | None = None
    # Deliberately not the Literals: an unknown sort or filter is ignored instead of failing.
    sort: str | None = None
    caption_filter: str | None = None
    media_type_filter: str | None = None
    file_filter: str | None = None
    #: The whole set: an axis left out is cleared.
    ranges: GalleryRanges | None = None
    folder_path: str


class ComfyRunRunSettings(ComfyRunJobSettings):
    """Run ComfyUI workflow settings without ``paths``, for the generic operations contract."""

    source: ComfyEmbeddedSource | None = None
    start_path: str | None = None


class ComfyRunSettingsResponse(ComfyGenerateOutputSettings):
    """Prompt, seed and inputs per preset; the rest per folder."""

    #: The preset of the most recent run, in any folder.
    preset: str = ""
    overwrite_candidates: bool = False
    by_preset: dict[str, ComfyRunPresetSettings] = Field(default_factory=dict)


class AutomationSettingsResponse(BaseModel):
    """Each field is named after its job type."""

    folder_path: str
    auto_caption: AutoCaptionJobSettings = Field(default_factory=AutoCaptionJobSettings)
    set_captions: SetCaptionsJobSettings = Field(default_factory=SetCaptionsJobSettings)
    replace_captions: ReplaceCaptionsJobSettings = Field(default_factory=ReplaceCaptionsJobSettings)
    backup_captions: BackupCaptionsJobSettings = Field(default_factory=BackupCaptionsJobSettings)
    verify_captions: VerifyCaptionsJobSettings = Field(default_factory=VerifyCaptionsJobSettings)
    edit_captions: EditCaptionsJobSettings = Field(default_factory=EditCaptionsJobSettings)
    batch_rename: BatchRenameJobSettings = Field(default_factory=BatchRenameJobSettings)
    find_duplicates: FindDuplicatesJobSettings = Field(default_factory=FindDuplicatesJobSettings)
    check_quality: CheckQualityJobSettings = Field(default_factory=CheckQualityJobSettings)
    watermark: WatermarkJobSettings = Field(default_factory=WatermarkJobSettings)
    resize: ResizeJobSettings = Field(default_factory=ResizeJobSettings)
    split_video: SplitVideoJobSettings = Field(default_factory=SplitVideoJobSettings)
    trim_video: TrimVideoJobSettings = Field(default_factory=TrimVideoJobSettings)
    comfy_run: ComfyRunSettingsResponse = Field(default_factory=ComfyRunSettingsResponse)
    comfy_showcase: ComfyShowcaseJobSettings = Field(default_factory=ComfyShowcaseJobSettings)


type ServerEvent = Annotated[
    JobEvent
    | JobsRemovedEvent
    | ExternalJobsEvent
    | HeartbeatEvent
    | FolderEvent
    | ComfyPresetsEvent
    | StarsEvent
    | VideoEditEvent
    | AudioEditEvent
    | VideoProjectExportEvent
    | NotificationEvent
    | ResyncEvent,
    Field(discriminator="type"),
]
