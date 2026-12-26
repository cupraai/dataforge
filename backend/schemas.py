from itertools import pairwise
from pathlib import Path
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from constants import (
    ADJUST_MAX_HUE,
    AUDIO_EQ_MAX_DB,
    AUDIO_HIGH_CUT_MAX_HZ,
    AUDIO_HIGH_CUT_MIN_HZ,
    AUDIO_LOW_CUT_MAX_HZ,
    AUDIO_LOW_CUT_MIN_HZ,
    AUDIO_PITCH_MAX_SEMITONES,
    AUTO_ADJUST_DEFAULT_AMOUNT,
    DEFAULT_COMFY_GENERATE_COUNT,
    DEFAULT_GALLERY_CARD_ACTIONS,
    DEFAULT_GALLERY_SORT,
    DEFAULT_QUALITY_IMAGE_RESOLUTION,
    DEFAULT_QUALITY_MAX_SECONDS,
    DEFAULT_QUALITY_MIN_SECONDS,
    DEFAULT_QUALITY_VIDEO_RESOLUTION,
    DEFAULT_RESIZE_MEGAPIXELS,
    DEFAULT_RESIZE_MULTIPLE,
    DEFAULT_SPLIT_INTERVAL_SECONDS,
    DEFAULT_SPLIT_LONGEST_SECONDS,
    DEFAULT_SPLIT_SHORTEST_SECONDS,
    DEFAULT_TRIM_LENGTH_SECONDS,
    LORA_STRENGTH_LIMIT,
    MAX_COMFY_GENERATE_COUNT,
    MAX_COMFY_GENERATE_PREFIX_LENGTH,
    MAX_FILL_INSTRUCTION_LENGTH,
    MAX_IMAGE_FILLS,
    MAX_QUALITY_CLIP_SECONDS,
    MAX_QUALITY_RESOLUTION,
    MAX_RESIZE_MEGAPIXELS,
    MAX_RESIZE_MULTIPLE,
    MAX_SAVED_SNIPPET_NAME_LENGTH,
    MAX_SAVED_SNIPPET_TEXT_LENGTH,
    MAX_SHOWCASE_ITEM_LORAS,
    MAX_SHOWCASE_ITEMS,
    MAX_SHOWCASE_LABEL_LENGTH,
    MAX_SHOWCASE_SET_NAME_LENGTH,
    MAX_SHOWCASE_SUBJECT_LORAS,
    MAX_SPLIT_CLIP_SECONDS,
    MAX_TRIM_LENGTH_SECONDS,
    MAX_WORKFLOW_NAME_LENGTH,
    MAX_WORKFLOW_STEPS,
    MIN_QUALITY_RESOLUTION,
    MIN_SPLIT_CLIP_SECONDS,
    MIN_TRIM_LENGTH_SECONDS,
    VIDEO_PROJECT_AUDIO_EXTENSIONS,
    VIDEO_PROJECT_IMAGE_EXTENSIONS,
    VIDEO_PROJECT_MAX_KEYFRAMES,
    VIDEO_PROJECT_MAX_TRACKS,
    VIDEO_PROJECT_MIN_CLIP_SECONDS,
    VIDEO_PROJECT_TIME_EPSILON,
    VIDEO_PROJECT_VIDEO_EXTENSIONS,
)
from path_resolve import is_plain_filename


class _FiniteModel(BaseModel):
    """Rejects NaN and Infinity in float fields across the wire."""

    model_config = ConfigDict(allow_inf_nan=False)


# PEP 695 ``type`` aliases so pydantic emits named schemas, which become TS unions.

#: ``no_caption`` is a job stat key, not one of these; ``unreadable`` is never offered as empty.
type CaptionStatus = Literal["none", "empty", "text", "unreadable"]

#: ``encoding``: not UTF-8. ``access``: could not be opened, perhaps held by another program.
type CaptionReadError = Literal["encoding", "access"]

#: Which file holds the caption: ``.txt`` wins when both exist.
type CaptionSidecarExtension = Literal[".txt", ".json"]

#: Where a caption job writes: the whole caption, or an Ideogram JSON caption's description.
type CaptionFormat = Literal["text", "ideogram"]

#: GIF renders as ``<img>``; ``model`` is a weights file, never captioned or shown as media.
type MediaType = Literal["image", "video", "gif", "audio", "model"]

#: Where a folder tree starts: ``home``, the POSIX ``root``, or a Windows drive by its type.
type FolderRootKind = Literal["home", "root", "fixed", "removable", "network", "optical", "ram"]

#: From tensor names; adapters by factoring (LoRA, LoKr, LoHa); checkpoints bundle a VAE.
type ModelKind = Literal[
    "checkpoint",
    "diffusion",
    "lora",
    "lokr",
    "loha",
    "controlnet",
    "embedding",
    "text_encoder",
    "vision_encoder",
    "vae",
    "upscaler",
]

type WatermarkSizeName = Literal["small", "medium", "large"]
#: Shared by the text and the PNG mark.
type WatermarkOpacity = Literal[25, 50, 75, 100]
#: ``tiled`` repeats the mark over the whole frame, each row shifted along from the one above.
type WatermarkPosition = Literal[
    "top_left",
    "top_center",
    "top_right",
    "center_left",
    "center",
    "center_right",
    "bottom_left",
    "bottom_center",
    "bottom_right",
    "tiled",
]

#: Which sampler input a workflow's text reached; anything not named negative counts as positive.
type ComfyPromptRole = Literal["positive", "negative"]
#: Whether a sampling pass ran, a switch routed around it, or it is bypassed in the editor.
#: ``disabled`` is a map box whose own on/off input is off, such as a Spectrum node's.
type ComfyPassStatus = Literal["ran", "switched_off", "bypassed", "disabled"]
type ComfyMapNodeKind = Literal[
    "pass", "model", "loras", "spectrum", "clip", "vae", "prompt", "input", "output"
]
type ComfyMediaKind = Literal["image", "video", "audio"]
#: A property of the file that tells same-named outputs apart.
type ComfyMatchProperty = Literal["size", "aspect_ratio", "length"]
#: How the dialog edits a ``DataForge <name>`` node: a checkbox, whole number, number or text.
type ComfyInputKind = Literal["boolean", "integer", "number", "text"]
type ComfyInputValue = bool | int | Annotated[float, Field(allow_inf_nan=False)] | str
#: What a preset's source loader takes: a still or a clip.
type ComfySourceKind = Literal["image", "video"]
#: Whether Run ComfyUI workflow edits the scope's files or makes new ones.
type ComfyRunMode = Literal["edit", "generate"]

#: ``off`` and ``on`` switch thinking; the rest are effort levels, weakest first.
type Thinking = Literal["off", "on", "none", "low", "medium", "high", "xhigh", "max"]
#: Where a caption job puts the folder's .sysprompt, relative to the user's own text.
type SyspromptPlacement = Literal["off", "before", "after"]

type JobStatus = Literal["queued", "running", "completed", "failed", "cancelled", "interrupted"]
type JobType = Literal[
    "auto_caption",
    "strip_metadata",
    "set_captions",
    "replace_captions",
    "find_duplicates",
    "check_quality",
    "verify_captions",
    "check_caption_rules",
    "edit_captions",
    "batch_rename",
    "backup_captions",
    "restore_captions",
    "watermark",
    "auto_adjust",
    "resize",
    "split_video",
    "trim_video",
    "comfy_run",
    "comfy_showcase",
]

type NotificationVariant = Literal["danger", "warning", "success"]

#: ``job`` rows are composed server-side; ``client`` rows are toasts the UI posted back.
type NotificationSource = Literal["job", "client"]

#: The drawer's status filter; ``stopped`` covers both cancelled and interrupted.
type JobHistoryStatus = Literal["active", "completed", "failed", "stopped"]

#: ``prepend`` and ``append`` ignore the search term.
type CaptionReplaceMode = Literal["replace", "prepend", "append"]

#: Named rather than a raw distance so the wire does not depend on hash width.
type DuplicateThreshold = Literal["exact", "near", "loose"]

#: The suffix never crosses the wire; the backend resolves the filename.
type SidecarKind = Literal["issue", "duplicate", "quality", "empty_caption"]

#: ``error``: AI-Toolkit skips or cannot use the file, or it teaches an obvious defect.
type QualitySeverity = Literal["error", "warning"]
#: ``QUALITY_CHECK_LABELS`` in constants names each one.
type QualityCheck = Literal[
    "unreadable",
    "truncated",
    "trainer_skips",
    "low_resolution",
    "extreme_aspect",
    "anamorphic",
    "scene_cut",
    "too_short",
    "too_long",
    "soft",
    "motion_blur",
    "interlaced",
    "compression",
    "low_bitrate",
    "noise",
    "posterized",
    "palette",
    "borders",
    "dark",
    "bright",
    "low_contrast",
    "blown_highlights",
    "crushed_shadows",
    "monochrome",
    "hdr",
    "color_profile",
    "cmyk",
    "transparency",
    "animated",
    "static",
    "low_frame_rate",
    "variable_frame_rate",
    "repeated_frames",
    "frozen",
    "fade",
    "flicker",
]


class Breadcrumb(BaseModel):
    name: str
    path: str


class FolderCoverItem(BaseModel):
    """One file of a folder card's mosaic; ``modified_at`` and ``size`` key its thumbnail."""

    path: str
    modified_at: str
    size: int


class Subfolder(BaseModel):
    """Counts and cover are empty on ``/api/folders/contents``; they arrive from
    ``/api/folders/subfolder-stats``."""

    name: str
    path: str
    #: A dot name, a name in `.hidden`, or the system's hidden flag; the client decides.
    hidden: bool = False
    file_count: int | None = None
    captioned_count: int | None = None
    issue_count: int | None = None
    duplicate_count: int | None = None
    cover: list[FolderCoverItem] = Field(default_factory=list)


class SubfolderStats(BaseModel):
    path: str
    file_count: int
    captioned_count: int
    issue_count: int = 0
    duplicate_count: int = 0
    #: Up to four of the oldest images, GIFs or videos by creation time, oldest first.
    cover: list[FolderCoverItem] = Field(default_factory=list)


class SubfolderStatsResponse(BaseModel):
    folder: str
    subfolders: list[SubfolderStats]


class FolderCounts(BaseModel):
    path: str
    file_count: int
    captioned_count: int


class FolderCountsResponse(BaseModel):
    """Counts of folders from anywhere, in the order asked; unreadable ones are left out."""

    folders: list[FolderCounts]


class ModelInfoResponse(_FiniteModel):
    """What a safetensors header says, read without loading the weights."""

    path: str
    #: The header's ``__metadata__`` as written; values that are not strings are dropped.
    metadata: dict[str, str] = Field(default_factory=dict)
    tensor_count: int
    parameter_count: int
    #: How the weights are stored, such as ``BF16``, ``FP8 scaled`` or ``INT8 ConvRot``.
    precision: str | None = None
    architecture: str | None = None
    title: str | None = None
    #: ``None`` when the tensor names match no known layout.
    kind: ModelKind | None = None
    #: The most common low-rank width; ``None`` for full weights and a LoKr without a low-rank half.
    rank: int | None = None
    #: The most common LoKr Kronecker factor.
    factor: int | None = None
    alpha: float | None = None
    step: int | None = None
    epoch: int | None = None
    trigger_words: list[str] = Field(default_factory=list)
    software: str | None = None


class QualityFinding(BaseModel):
    check: QualityCheck
    severity: QualitySeverity
    #: One sentence with the measured numbers, written for the gallery.
    message: str


class GalleryItem(_FiniteModel):
    name: str
    path: str
    description: str | None
    has_description: bool
    has_caption_file: bool
    issue_fixes: list[str] = Field(default_factory=list)
    rule_findings: list[str] = Field(default_factory=list)
    has_issue_file: bool = False
    #: The ``caption_revision`` each source's findings describe; ``None`` when unknown.
    issue_fixes_revision: str | None = None
    rule_findings_revision: str | None = None
    #: Group membership comes from ``/api/duplicates``, never from the item.
    duplicate_group: str | None = None
    has_duplicate_file: bool = False
    #: Check quality's findings for the file as it is now; a changed file has none until rerun.
    quality_findings: list[QualityFinding] = Field(default_factory=list)
    #: Staging is a child directory, so this is not answered from ``scan.files``.
    has_candidate: bool = False
    #: The staged filename, which differs from this item's whenever the source is not a PNG.
    candidate_name: str | None = None
    #: The ComfyUI preset that made it; ``None`` without a readable record.
    candidate_preset: str | None = None
    #: The Watermark job wrote a same-named copy into the ``watermarked`` child directory.
    has_watermarked_copy: bool = False
    caption_status: CaptionStatus
    #: What a caption save must name as its base; ``None`` when there is no file to replace.
    caption_revision: str | None = None
    caption_read_error: CaptionReadError | None = None
    caption_extension: CaptionSidecarExtension | None = None
    media_type: MediaType
    width: int | None = None
    height: int | None = None
    #: Empty for stills, GIFs, non-MP4-family containers, and audio mutagen cannot read.
    duration: float | None = None
    size: int | None = None
    #: Filesystem creation time; unknown when the filesystem does not expose birthtime.
    created_at: str | None = None
    modified_at: str | None = None
    has_backup: bool = False
    #: Models only, read from the header; ``None`` for an unreadable header or unknown layout.
    model_kind: ModelKind | None = None
    #: ``#rrggbb`` average of the thumbnail last served for this exact file; ``None`` until then.
    placeholder_color: str | None = None
    #: When the file was starred; ``None`` when it is not.
    starred_at: str | None = None


class DuplicateGroup(BaseModel):
    """Members are resolved from the folder on every request, not stored."""

    group: str
    #: 0 means identical after downscaling.
    max_distance: int
    threshold: str
    members: list[GalleryItem]


class DuplicateGroupsResponse(BaseModel):
    folder: str
    groups: list[DuplicateGroup]
    #: Sidecars whose group has no other member left.
    stale: list[str] = Field(default_factory=list)
    #: Required so a new route cannot omit the confirmation that guards an irreversible delete.
    deletes_to_trash: bool


class DuplicateResolveRequest(BaseModel):
    keep: str
    #: Deleted through the same path as any other media delete.
    discard: list[str]


class RetainedFile(BaseModel):
    """A related file a delete could not remove; the media itself is already gone."""

    path: str
    message: str


class MediaDeleteResponse(BaseModel):
    path: str
    deleted: list[str] = Field(default_factory=list)
    retained: list[RetainedFile] = Field(default_factory=list)
    #: Full paths now in the Recycle Bin, media first; empty where deletes are permanent.
    recycled: list[str] = Field(default_factory=list)
    #: The star the recycled media had, for an undo to give back; ``None`` when there is none.
    starred_at: str | None = None


class DuplicateResolveResponse(BaseModel):
    kept: str
    deleted: list[str]
    failed: list[str] = Field(default_factory=list)
    #: Every delete that went through: what it recycled for an undo, and what it left behind.
    deletes: list[MediaDeleteResponse] = Field(default_factory=list)


class DuplicateDismissRequest(BaseModel):
    #: Findings are cleared and no media is touched.
    paths: list[str]


class DuplicateDismissResponse(BaseModel):
    cleared: list[str]
    failed: list[str] = Field(default_factory=list)


class QualityDismissRequest(BaseModel):
    #: Findings are cleared and no media is touched; a rerun can flag the files again.
    paths: list[str] = Field(min_length=1)


class QualityDismissResponse(BaseModel):
    cleared: list[str]
    failed: list[str] = Field(default_factory=list)


class QualityCheckRequest(BaseModel):
    #: Checked with its folder's remembered Check quality settings, as the job would.
    path: str


class QualityCheckResponse(BaseModel):
    #: The file as its folder lists it now, carrying the new findings.
    item: GalleryItem


class SidecarDeleteRequest(BaseModel):
    folder: str
    kind: SidecarKind


class SidecarDeleteResponse(BaseModel):
    folder: str
    kind: SidecarKind
    #: Names, not paths.
    deleted: list[str]
    #: A locked file lands here rather than aborting the sweep.
    failed: list[str]
    deletes_to_trash: bool


class FolderTrashResponse(BaseModel):
    #: False as soon as one of the folders asked about is on a drive without a trash.
    deletes_to_trash: bool


class FolderDeleteResponse(BaseModel):
    path: str
    parent: str
    deletes_to_trash: bool


class FolderChangesResponse(BaseModel):
    """``full`` means refetch; ``stale_subfolders`` names subfolders whose counts changed."""

    full: bool = False
    fingerprint: str
    changed: list[GalleryItem] = Field(default_factory=list)
    removed: list[str] = Field(default_factory=list)
    stale_subfolders: list[str] = Field(default_factory=list)


class FolderResponse(BaseModel):
    path: str
    home: str
    parent: str | None
    breadcrumbs: list[Breadcrumb]
    subfolders: list[Subfolder]
    items: list[GalleryItem]
    #: The folder's own .sysprompt; a parent's file does not count.
    has_sysprompt: bool = False
    #: A valid Markdown .sysprompt reaches this folder, its own or a parent's.
    sysprompt_applies: bool = False
    has_caption_backup: bool = False
    #: The folder's own .captionrules; a parent's file does not count.
    has_caption_rules: bool = False
    #: The folder's own .note text; blank when there is none.
    note: str = ""
    item_count: int
    subfolder_count: int
    fingerprint: str = ""


class HealthResponse(BaseModel):
    status: str = "ok"


class SystemSpecsResponse(_FiniteModel):
    cpu_name: str
    cpu_cores: int
    cpu_load_percent: float | None = None
    cpu_temperature_celsius: float | None = None
    cpu_power_watts: float | None = None
    memory_total_bytes: int
    memory_used_bytes: int
    gpu_name: str | None = None
    gpu_memory_bytes: int | None = None
    gpu_memory_used_bytes: int | None = None
    gpu_load_percent: float | None = None
    gpu_temperature_celsius: float | None = None
    gpu_power_watts: float | None = None
    gpu_power_limit_watts: float | None = None
    gpu_fan_percent: float | None = None
    gpu_available: bool = False


class GpuProcessMemory(BaseModel):
    pid: int
    name: str
    #: The configured service the process serves: "Vision server", "ComfyUI", "AI-Toolkit"
    #: or "DataForge".
    service: str | None = None
    used_bytes: int


class PerformanceDisk(BaseModel):
    #: The drive letter on Windows (``C:``), else the mount point.
    name: str
    mountpoint: str
    filesystem: str
    total_bytes: int
    used_bytes: int


class SystemPerformanceResponse(_FiniteModel):
    """Settings > About > Performance. Rates cover the time since the previous read."""

    os_name: str
    architecture: str
    uptime_seconds: float | None = None
    cpu_name: str
    cpu_cores: int | None = None
    cpu_threads: int
    cpu_clock_mhz: float | None = None
    #: False where the OS reports only the rated base clock (Windows).
    cpu_clock_is_live: bool = False
    cpu_load_percent: float | None = None
    cpu_core_load_percents: list[float] = Field(default_factory=list)
    cpu_temperature_celsius: float | None = None
    cpu_power_watts: float | None = None
    memory_total_bytes: int
    memory_used_bytes: int
    swap_total_bytes: int | None = None
    swap_used_bytes: int | None = None
    gpu_available: bool = False
    gpu_name: str | None = None
    gpu_driver: str | None = None
    gpu_memory_bytes: int | None = None
    gpu_memory_used_bytes: int | None = None
    gpu_load_percent: float | None = None
    gpu_temperature_celsius: float | None = None
    gpu_power_watts: float | None = None
    gpu_power_limit_watts: float | None = None
    gpu_clock_mhz: float | None = None
    gpu_max_clock_mhz: float | None = None
    gpu_memory_clock_mhz: float | None = None
    #: The fastest link the card and board agree on; an idle card drops below it.
    gpu_pcie_generation: int | None = None
    gpu_pcie_width: int | None = None
    #: Largest holders first; null where this platform cannot attribute VRAM to processes.
    gpu_processes: list[GpuProcessMemory] | None = None
    disks: list[PerformanceDisk] = Field(default_factory=list)
    disk_read_bytes_per_second: float | None = None
    disk_write_bytes_per_second: float | None = None
    network_received_bytes_per_second: float | None = None
    network_sent_bytes_per_second: float | None = None
    #: The backend process's share of the whole machine, like the load figures.
    process_cpu_percent: float | None = None
    process_memory_bytes: int | None = None
    process_threads: int | None = None
    process_uptime_seconds: float | None = None


class VisionLlmInfoResponse(BaseModel):
    """``model`` is the configured id; the rest is what the server reports, when it does."""

    model: str
    #: The server asked, so a dialog can name it when it does not answer.
    base_url: str = ""
    #: A single-model server answers any id with its one model; ``None`` when it cannot tell.
    served_model: str | None = None
    #: What the chat template offers, weakest first; ``None`` when unknown.
    thinking_choices: list[Thinking] | None = None
    #: Why no served model could be named, such as a refused API key.
    detail: str | None = None
    #: False only when the server did not answer, so no job can start.
    reachable: bool = True


type GallerySort = Literal[
    "name-asc",
    "name-desc",
    "date-asc",
    "date-desc",
    "created-asc",
    "created-desc",
    "size-asc",
    "size-desc",
    "caption-asc",
    "caption-desc",
    "megapixels-asc",
    "megapixels-desc",
    "duration-asc",
    "duration-desc",
    "starred-asc",
    "starred-desc",
]


type GalleryCaptionFilter = Literal["all", "captioned", "issue", "uncaptioned"]

#: ``video`` means has motion, so it covers GIFs as well as MP4s.
type GalleryMediaTypeFilter = Literal["all", "image", "video", "audio"]

#: A Files filter; each kind is also offered inverted, with a ``not-`` prefix.
type GalleryFileFilter = Literal[
    "all",
    "edited",
    "watermarked",
    "duplicates",
    "quality",
    "candidates",
    "starred",
    "not-edited",
    "not-watermarked",
    "not-duplicates",
    "not-quality",
    "not-candidates",
    "not-starred",
]


type ThemePreference = Literal["system", "light", "dark"]

#: Which pictured files a folder card's mosaic shows; ``starred`` shows only starred ones.
type FolderCoverOrder = Literal["oldest", "newest", "starred"]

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


type AppSettingKey = Literal[
    "vision_base_url",
    "vision_api_key",
    "vision_model",
    "vision_max_tokens",
    "vision_top_k",
    "draft_caption_threshold",
    "thinking_temperature",
    "thinking_top_p",
    "thinking_min_p",
    "thinking_presence_penalty",
    "thinking_repeat_penalty",
    "instruct_temperature",
    "instruct_top_p",
    "instruct_min_p",
    "instruct_presence_penalty",
    "instruct_repeat_penalty",
    "image_max_pixels",
    "video_keyframes_per_second",
    "video_max_keyframes",
    "video_frame_max_pixels",
    "video_frame_min_pixels",
    "comfy_base_url",
    "fill_diffusion_model",
    "fill_text_encoder",
    "fill_vae",
    "fill_turbo_lora",
    "fill_quality_steps",
    "fill_quality_cfg",
    "ai_toolkit_base_url",
    "fizgig_base_url",
    "thumbnail_cache_max_mb",
    "job_history_days",
    "notification_history_days",
]

type SettingSource = Literal["saved", "env", "default"]

type FallbackSource = Literal["env", "default"]


class TextSettingState(BaseModel):
    value: str
    source: SettingSource
    fallback: str
    fallback_source: FallbackSource


class NumberSettingState(_FiniteModel):
    value: int | float
    source: SettingSource
    fallback: int | float
    fallback_source: FallbackSource
    minimum: int | float
    maximum: int | float | None


class SecretSettingState(BaseModel):
    """Never carries the secret itself, only whether one applies and where it comes from."""

    is_set: bool
    source: SettingSource
    fallback_source: FallbackSource


class AppSettingsResponse(BaseModel):
    """``fallback`` is what a reset restores: the environment's value, else the default."""

    vision_base_url: TextSettingState
    vision_api_key: SecretSettingState
    vision_model: TextSettingState
    vision_max_tokens: NumberSettingState
    vision_top_k: NumberSettingState
    draft_caption_threshold: NumberSettingState
    thinking_temperature: NumberSettingState
    thinking_top_p: NumberSettingState
    thinking_min_p: NumberSettingState
    thinking_presence_penalty: NumberSettingState
    thinking_repeat_penalty: NumberSettingState
    instruct_temperature: NumberSettingState
    instruct_top_p: NumberSettingState
    instruct_min_p: NumberSettingState
    instruct_presence_penalty: NumberSettingState
    instruct_repeat_penalty: NumberSettingState
    image_max_pixels: NumberSettingState
    video_keyframes_per_second: NumberSettingState
    video_max_keyframes: NumberSettingState
    video_frame_max_pixels: NumberSettingState
    video_frame_min_pixels: NumberSettingState
    comfy_base_url: TextSettingState
    fill_diffusion_model: TextSettingState
    fill_text_encoder: TextSettingState
    fill_vae: TextSettingState
    fill_turbo_lora: TextSettingState
    fill_quality_steps: NumberSettingState
    fill_quality_cfg: NumberSettingState
    ai_toolkit_base_url: TextSettingState
    fizgig_base_url: TextSettingState
    thumbnail_cache_max_mb: NumberSettingState
    job_history_days: NumberSettingState
    notification_history_days: NumberSettingState


class AppSettingsOverrides(_FiniteModel):
    """``None`` means not saved, so the environment or the default applies."""

    vision_base_url: str | None = None
    vision_api_key: str | None = None
    vision_model: str | None = None
    vision_max_tokens: int | None = None
    vision_top_k: int | None = None
    draft_caption_threshold: int | None = None
    thinking_temperature: float | None = None
    thinking_top_p: float | None = None
    thinking_min_p: float | None = None
    thinking_presence_penalty: float | None = None
    thinking_repeat_penalty: float | None = None
    instruct_temperature: float | None = None
    instruct_top_p: float | None = None
    instruct_min_p: float | None = None
    instruct_presence_penalty: float | None = None
    instruct_repeat_penalty: float | None = None
    image_max_pixels: int | None = None
    video_keyframes_per_second: int | None = None
    video_max_keyframes: int | None = None
    video_frame_max_pixels: int | None = None
    video_frame_min_pixels: int | None = None
    comfy_base_url: str | None = None
    fill_diffusion_model: str | None = None
    fill_text_encoder: str | None = None
    fill_vae: str | None = None
    fill_turbo_lora: str | None = None
    fill_quality_steps: int | None = None
    fill_quality_cfg: float | None = None
    ai_toolkit_base_url: str | None = None
    fizgig_base_url: str | None = None
    thumbnail_cache_max_mb: int | None = None
    job_history_days: int | None = None
    notification_history_days: int | None = None


class AppSettingsUpdate(AppSettingsOverrides):
    """A key in both ``reset`` and the values ends up saved with the new value."""

    reset: list[AppSettingKey] = Field(default_factory=list)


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


#: ``instructions`` serves Edit captions, ``verify_instructions`` Verify captions, and
#: ``comfy_prompts`` the ComfyUI dialogs.
type SnippetBook = Literal["instructions", "verify_instructions", "comfy_prompts"]


class SavedSnippet(BaseModel):
    """Names are unique ignoring case within one book."""

    name: Annotated[
        str,
        StringConstraints(
            strip_whitespace=True, min_length=1, max_length=MAX_SAVED_SNIPPET_NAME_LENGTH
        ),
    ]
    text: Annotated[
        str,
        StringConstraints(
            strip_whitespace=True, min_length=1, max_length=MAX_SAVED_SNIPPET_TEXT_LENGTH
        ),
    ]


class SavedSnippetsResponse(BaseModel):
    #: Sorted by name, ignoring case.
    snippets: list[SavedSnippet] = Field(default_factory=list)


#: ``setup`` is the checksum-verified build setup installs into the clone.
type FfmpegSource = Literal["setup", "path", "bundled"]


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


class ThumbnailCacheStats(BaseModel):
    directory: str
    file_count: int
    size_bytes: int


class ThumbnailCacheCleared(BaseModel):
    removed_files: int
    freed_bytes: int


type GalleryDisplayMode = Literal["large", "small", "list"]


class GalleryRange(BaseModel):
    """``min <= value < max``, the way Statistics buckets values; ``None`` leaves a side open."""

    model_config = ConfigDict(allow_inf_nan=False)

    min: float | None = None
    max: float | None = None


class GalleryRanges(BaseModel):
    """Megapixels, seconds of video, and characters of a text caption."""

    megapixels: GalleryRange | None = None
    duration: GalleryRange | None = None
    caption_length: GalleryRange | None = None

    @model_validator(mode="after")
    def _drop_unusable(self) -> GalleryRanges:
        # An open or inverted range narrows nothing or everything; the gallery reads it as unset.
        for axis in type(self).model_fields:
            bounds = getattr(self, axis)
            if bounds is None:
                continue
            if (bounds.min is None and bounds.max is None) or (
                bounds.min is not None and bounds.max is not None and bounds.min >= bounds.max
            ):
                setattr(self, axis, None)
        return self


class GalleryDisplaySettingsResponse(BaseModel):
    """How one folder's gallery is shown; a folder never chosen for gets the defaults."""

    mode: GalleryDisplayMode = "large"
    sort: GallerySort = DEFAULT_GALLERY_SORT
    caption_filter: GalleryCaptionFilter = "all"
    media_type_filter: GalleryMediaTypeFilter = "all"
    file_filter: GalleryFileFilter = "all"
    ranges: GalleryRanges = Field(default_factory=GalleryRanges)
    folder_path: str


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


class CaptionUpdate(BaseModel):
    text: str = ""
    resolve_issue: bool = False
    #: The revision the text was edited from, ``None`` for no caption; required so no blind overwrite.
    base_revision: str | None


class CaptionSaveResponse(BaseModel):
    description: str | None
    has_description: bool
    has_caption_file: bool
    caption_status: CaptionStatus
    caption_revision: str | None = None
    caption_read_error: CaptionReadError | None = None
    caption_extension: CaptionSidecarExtension | None = None
    caption_file: str = ""
    issue_fixes: list[str] = Field(default_factory=list)
    rule_findings: list[str] = Field(default_factory=list)
    has_issue_file: bool = False
    issue_fixes_revision: str | None = None
    rule_findings_revision: str | None = None


class CaptionBackupResponse(BaseModel):
    exists: bool
    description: str | None = None
    #: When the backup was made.
    created_at: str | None = None


class InstructionFileState(BaseModel):
    """The effective source and usability of one folder instruction file."""

    origin: Literal["local", "inherited", "missing"]
    status: Literal["ready", "missing", "empty", "invalid", "unreadable"]
    source_path: str | None
    relative_path: str | None
    text: str
    message: str | None


class InstructionFileResponse(BaseModel):
    """A .sysprompt or .captionrules as one folder sees it."""

    #: The folder's own file; empty when it has none.
    text: str
    has_file: bool
    #: The nearest parent holding the file; it applies wherever the folder has none of its own.
    parent_folder: str | None
    #: The parent's file as seen from the folder, e.g. ``../.captionrules``.
    parent_relative_path: str | None
    parent_text: str
    state: InstructionFileState
    #: Report a broken parent independently so a usable local override still opens.
    parent_state: InstructionFileState | None
    #: A queued or running job that reads this file; saves are refused until it finishes.
    locked_by_job_id: str | None


class FolderInstructionsResponse(BaseModel):
    sysprompt: InstructionFileResponse
    caption_rules: InstructionFileResponse
    #: A starting point for a folder without caption rules.
    caption_rules_template: str


class InstructionFileUpdate(BaseModel):
    text: str


class FolderNoteUpdate(BaseModel):
    text: str


class FolderNoteResponse(BaseModel):
    #: Blank once the note is deleted.
    text: str


class JobSelectionRequest(BaseModel):
    #: ``min_length``: an empty list is a client that meant "nothing", never "everything".
    paths: list[str] | None = Field(
        default=None,
        min_length=1,
        description=(
            "Absolute media paths to limit the job to. Omit to process the full folder; "
            "an empty list is refused."
        ),
    )


# Each start request inherits its settings model; extra start-only fields are never stored.


class AutoCaptionJobSettings(BaseModel):
    thinking: Thinking = "max"
    preserve_thinking: bool = Field(
        default=True,
        description="Keep earlier assistant reasoning in the rendered prompt.",
    )
    caption_audio: bool = Field(
        default=False,
        description="Send each clip's audio track with its keyframes. Needs an omni model.",
    )
    caption_format: CaptionFormat = Field(
        default="text",
        description=(
            "Write prose, or fill every field of an image's Ideogram 4 JSON caption for a "
            "photograph; videos are skipped then."
        ),
    )


class AutoCaptionStartRequest(JobSelectionRequest, AutoCaptionJobSettings):
    pass


class SetCaptionsJobSettings(BaseModel):
    caption: str = ""
    caption_format: CaptionFormat = Field(
        default="text",
        description="Write prose, or write it as an Ideogram 4 JSON caption's description.",
    )


class SetCaptionsRunSettings(SetCaptionsJobSettings):
    # Never remembered: overwriting must be re-chosen every run.
    overwrite: bool = False


class SetCaptionsStartRequest(JobSelectionRequest, SetCaptionsRunSettings):
    pass


class ReplaceCaptionsJobSettings(BaseModel):
    """``search`` and flags are unconstrained, so a refusal is the job's own 400."""

    mode: CaptionReplaceMode = "replace"
    search: str = ""
    replacement: str = ""
    use_regex: bool = False
    case_sensitive: bool = False


class ReplaceCaptionsRunSettings(ReplaceCaptionsJobSettings):
    # Never remembered: persisting it would make "no backup" sticky.
    backup: bool = Field(
        default=True,
        description="Copy each caption into .backup before overwriting it.",
    )


class ReplaceCaptionsStartRequest(JobSelectionRequest, ReplaceCaptionsRunSettings):
    pass


class ReplaceCaptionsPreviewRequest(JobSelectionRequest, ReplaceCaptionsJobSettings):
    pass


class CaptionReplacePreviewSample(BaseModel):
    name: str
    before: str
    after: str


class ReplaceCaptionsPreviewResponse(BaseModel):
    """``error`` is inline rather than a 400 so the dialog can show it while typing."""

    folder: str
    total: int = 0
    matched: int = 0
    #: Media file paths whose caption would change, including same-stem siblings.
    matched_paths: list[str] = Field(default_factory=list)
    samples: list[CaptionReplacePreviewSample] = Field(default_factory=list)
    error: str | None = None


class FindDuplicatesJobSettings(BaseModel):
    threshold: DuplicateThreshold = "near"


class FindDuplicatesStartRequest(JobSelectionRequest, FindDuplicatesJobSettings):
    pass


class StripMetadataStartRequest(JobSelectionRequest):
    pass


class EmptyJobSettings(BaseModel):
    """A job with nothing to set, as a workflow step stores it."""


class AutoAdjustRunSettings(BaseModel):
    # Never remembered: discarding earlier adjustments must be re-chosen every run.
    replace_adjustments: bool = Field(
        default=False,
        description="Reset every Adjust tool first, so a file keeps only the wand's suggestion.",
    )
    reset_adjustments: bool = Field(
        default=False,
        description="Reset only color adjustments to zero without applying the wand; overrides replace.",
    )


class AutoAdjustStartRequest(JobSelectionRequest, AutoAdjustRunSettings):
    pass


class CheckCaptionRulesStartRequest(JobSelectionRequest):
    pass


class BatchRenameJobSettings(BaseModel):
    stem: str = ""
    # Unconstrained so an out-of-range number is the job's own 400.
    start_number: int = 1


class BatchRenameStartRequest(JobSelectionRequest, BatchRenameJobSettings):
    pass


class BackupCaptionsJobSettings(BaseModel):
    """Registered so every dialog job travels the same path, with no settings to remember."""


class BackupCaptionsStartRequest(JobSelectionRequest, BackupCaptionsJobSettings):
    pass


class RestoreCaptionsStartRequest(JobSelectionRequest):
    pass


class RestoreCaptionsPreviewRequest(JobSelectionRequest):
    pass


class AutoCaptionPreviewRequest(JobSelectionRequest):
    caption_format: CaptionFormat = "text"


AutoCaptionOutcome = Literal[
    "from_scratch",
    "draft",
    "long_enough",
    "complete",
    "video",
    "unreadable",
]


class AutoCaptionPreviewResponse(BaseModel):
    """What Auto-caption would do with each caption in scope; same-stem files count once."""

    total: int
    #: Short captions it expands.
    drafts: int
    #: Missing or empty captions it writes from the media alone.
    from_scratch: int
    #: Left alone: their text cannot be read.
    unreadable: int
    #: Left alone: already longer than the draft threshold.
    long_enough: int
    #: Left alone by an Ideogram 4 run: every field is filled.
    complete: int
    #: Left alone by an Ideogram 4 run, which captions images only.
    videos: int
    #: Per-media-file outcome, keyed by absolute path, for the job sheet's strip.
    outcomes: dict[str, AutoCaptionOutcome] = Field(default_factory=dict)


class CaptionBackupCompareSample(BaseModel):
    name: str
    #: The media file, for its thumbnail; ``version`` busts the browser cache when it changes.
    path: str
    version: str | None = None
    backup: str
    #: ``None`` when the file has no caption, so a restore would create it.
    current: str | None = None
    #: The current caption's revision: restoring this one caption replaces only what was compared.
    revision: str | None = None
    error: str | None = None


class RestoreCaptionsPreviewResponse(BaseModel):
    """Counts cover every backup in scope; ``samples`` lists every differing one."""

    total: int = 0
    changed: int = 0
    missing: int = 0
    unchanged: int = 0
    orphaned: int = 0
    #: Media file paths whose current caption already matches the backup.
    unchanged_paths: list[str] = Field(default_factory=list)
    #: Newest backup sidecar timestamp in ISO UTC, when any backup file was read.
    updated_at: str | None = None
    samples: list[CaptionBackupCompareSample] = Field(default_factory=list)


class WatermarkJobSettings(BaseModel):
    text_enabled: bool = True
    # Unconstrained so refusal is the job's own 400.
    text: str = ""
    size: WatermarkSizeName = "medium"
    opacity: WatermarkOpacity = 50
    position: WatermarkPosition = "bottom_right"
    image_enabled: bool = Field(
        default=False,
        description="Composite the stored watermark PNG; upload it first.",
    )
    image_size: WatermarkSizeName = "medium"
    image_opacity: WatermarkOpacity = 100
    #: Not the text's corner, so turning both marks on does not stack them.
    image_position: WatermarkPosition = "top_right"
    #: Off by default: the marked copy keeps the original's metadata unless asked otherwise.
    strip_metadata: bool = Field(
        default=False,
        description="Remove EXIF and container metadata from the watermarked copies.",
    )


class WatermarkStartRequest(JobSelectionRequest, WatermarkJobSettings):
    pass


class WatermarkImageInfo(BaseModel):
    available: bool
    width: int = 0
    height: int = 0
    #: The PNG's mtime in µs (ns would pass 2**53); part of the preview URL.
    revision: int = 0


#: Frame rates a render can convert to; ``VIDEO_FRAME_RATES`` in constants lists the same ones.
type VideoFrameRate = Literal[16, 24, 25, 30]

#: ``scenes`` cuts where the picture changes; ``interval`` cuts every ``interval_seconds``.
type SplitVideoMode = Literal["scenes", "interval"]

#: How small a picture change still counts as a new scene.
type SceneSensitivity = Literal["low", "medium", "high"]


class SplitVideoJobSettings(_FiniteModel):
    mode: SplitVideoMode = "scenes"
    sensitivity: SceneSensitivity = "medium"
    interval_seconds: float = Field(
        DEFAULT_SPLIT_INTERVAL_SECONDS, ge=MIN_SPLIT_CLIP_SECONDS, le=MAX_SPLIT_CLIP_SECONDS
    )
    #: Scenes only: a longer scene is divided into equal parts no longer than this.
    longest_seconds: float = Field(
        DEFAULT_SPLIT_LONGEST_SECONDS, ge=MIN_SPLIT_CLIP_SECONDS, le=MAX_SPLIT_CLIP_SECONDS
    )
    #: Shorter pieces are left out; 0 keeps every piece.
    shortest_seconds: float = Field(DEFAULT_SPLIT_SHORTEST_SECONDS, ge=0, le=MAX_SPLIT_CLIP_SECONDS)
    #: ``None`` keeps each source's own rate.
    frame_rate: VideoFrameRate | None = None

    @model_validator(mode="after")
    def _check(self) -> SplitVideoJobSettings:
        upper = self.longest_seconds if self.mode == "scenes" else self.interval_seconds
        if self.shortest_seconds > upper:
            limit = "longest clip" if self.mode == "scenes" else "clip length"
            raise ValueError(f"The shortest clip cannot be longer than the {limit}")
        return self


class SplitVideoStartRequest(JobSelectionRequest, SplitVideoJobSettings):
    pass


#: Which part of an overlong video Trim to length keeps.
type TrimVideoKeep = Literal["start", "middle", "end"]


class TrimVideoJobSettings(_FiniteModel):
    #: The played length, so a sped-up video keeps more of its source.
    max_seconds: float = Field(
        DEFAULT_TRIM_LENGTH_SECONDS, ge=MIN_TRIM_LENGTH_SECONDS, le=MAX_TRIM_LENGTH_SECONDS
    )
    keep: TrimVideoKeep = "start"


class TrimVideoRunSettings(TrimVideoJobSettings):
    # Never remembered: discarding earlier trims must be re-chosen every run.
    reset_trim: bool = Field(
        default=False,
        description="Clear the trim instead of shortening to the length.",
    )


class TrimVideoStartRequest(JobSelectionRequest, TrimVideoRunSettings):
    pass


class CheckQualityJobSettings(_FiniteModel):
    """What the files will be trained at, so a finding is judged at that size and rate."""

    resolution: int = Field(
        DEFAULT_QUALITY_IMAGE_RESOLUTION, ge=MIN_QUALITY_RESOLUTION, le=MAX_QUALITY_RESOLUTION
    )
    video_resolution: int = Field(
        DEFAULT_QUALITY_VIDEO_RESOLUTION, ge=MIN_QUALITY_RESOLUTION, le=MAX_QUALITY_RESOLUTION
    )
    #: AI-Toolkit's dataset ``fps``; with auto frame count a clip trains at its real length.
    fps: VideoFrameRate = 24
    min_seconds: float = Field(DEFAULT_QUALITY_MIN_SECONDS, ge=0, le=MAX_QUALITY_CLIP_SECONDS)
    max_seconds: float = Field(DEFAULT_QUALITY_MAX_SECONDS, gt=0, le=MAX_QUALITY_CLIP_SECONDS)

    @model_validator(mode="after")
    def _ordered_lengths(self) -> CheckQualityJobSettings:
        if self.min_seconds > self.max_seconds:
            raise ValueError("The shortest clip length must not exceed the longest")
        return self


class CheckQualityStartRequest(JobSelectionRequest, CheckQualityJobSettings):
    pass


#: Which frames are scaled to the budget; the rest are only trimmed to the grid.
type ResizeMode = Literal["larger", "smaller", "both"]


class ResizeJobSettings(_FiniteModel):
    megapixels: float = Field(DEFAULT_RESIZE_MEGAPIXELS, gt=0, le=MAX_RESIZE_MEGAPIXELS)
    multiple: int = Field(DEFAULT_RESIZE_MULTIPLE, ge=1, le=MAX_RESIZE_MULTIPLE)
    mode: ResizeMode = "larger"
    #: Videos only; ``None`` leaves each video's stored rate as it is.
    frame_rate: VideoFrameRate | None = None


class ResizeRunSettings(ResizeJobSettings):
    # Never remembered: discarding earlier sizing must be re-chosen every run.
    reset_size: bool = Field(
        default=False,
        description="Clear the size fit and scale instead of applying the budget.",
    )


class ResizeStartRequest(JobSelectionRequest, ResizeRunSettings):
    pass


class ResizePreviewRequest(JobSelectionRequest):
    pass


class ResizeSource(_FiniteModel):
    """What an edited file is resized from: its original, once cropped and turned."""

    #: ``None`` when the original could not be read.
    width: int | None = None
    height: int | None = None
    #: The sizing the edit already stores, which a new fit replaces.
    fit: SizeFit | None = None
    scale: float = 1.0
    frame_rate: VideoFrameRate | None = None


class ResizePreviewResponse(BaseModel):
    """Edited files by absolute path; every other file is resized as it is listed."""

    sources: dict[str, ResizeSource] = Field(default_factory=dict)


class ComfyPresetSettings(_FiniteModel):
    """What the dialog remembers for one workflow preset."""

    #: Empty runs the preset's own seeds.
    seed: int | None = None
    #: Named ``prompt_text`` because ``prompt`` is the whole graph elsewhere.
    prompt_text: str = ""
    #: By custom input name; a name left out runs with the value the preset was saved with.
    inputs: dict[str, ComfyInputValue] = Field(default_factory=dict)


class ComfyEditJobSettings(ComfyPresetSettings):
    """What a preset that edits files runs with; a workflow step keeps exactly these."""

    #: A stem, not a Literal: unknown names are the job's own 400.
    preset: str = ""
    #: Off by default so a re-run picks up where the last stopped.
    overwrite_candidates: bool = False


class ComfyGenerateOutputSettings(BaseModel):
    """Remembered per folder: how many runs, and what the files they write are called."""

    count: int = Field(DEFAULT_COMFY_GENERATE_COUNT, ge=1, le=MAX_COMFY_GENERATE_COUNT)
    #: Empty names the files after the preset.
    name_prefix: str = Field("", max_length=MAX_COMFY_GENERATE_PREFIX_LENGTH)
    #: Off by default: a generation prompt is rarely the caption a dataset wants.
    caption_from_prompt: bool = False


class ComfyRunJobSettings(ComfyEditJobSettings, ComfyGenerateOutputSettings):
    """Editing runs the scope's files into candidates; generating makes new files and ignores
    the scope. Only a preset with a source loader can edit, and it can generate too."""

    #: None lets the preset decide: a source loader edits, none generates.
    mode: ComfyRunMode | None = None


class ComfyEmbeddedSource(BaseModel):
    """The workflow a media file carries, cut down to one of its outputs."""

    path: str = Field(description="Absolute path to the image or video file")
    node_id: str = Field(description="The output node the workflow is trimmed to")


class ComfyRunStartRequest(JobSelectionRequest, ComfyRunJobSettings):
    """A generation preset accepts ``paths`` like every job and ignores them."""

    #: Uses the file's embedded workflow for each generation. Its settings are not remembered.
    source: ComfyEmbeddedSource | None = None
    #: What a generation's source loader loads; none runs the workflow without the loader.
    start_path: str | None = None


class ComfyRunPresetSettings(ComfyPresetSettings):
    """What Run ComfyUI workflow remembers for one preset."""

    mode: ComfyRunMode | None = None
    #: The start file of its last generation; the dialog drops one not in the open folder.
    start_path: str | None = None


class ComfyRunSettingsResponse(ComfyGenerateOutputSettings):
    """Prompt, seed and inputs per preset; the rest per folder."""

    #: The preset of the most recent run, in any folder.
    preset: str = ""
    overwrite_candidates: bool = False
    by_preset: dict[str, ComfyRunPresetSettings] = Field(default_factory=dict)


class ComfyPresetInput(BaseModel):
    """A node titled ``DataForge <name>`` beyond the fixed roles, editable in the dialog."""

    name: str
    kind: ComfyInputKind
    #: What the preset was saved with, shown as the placeholder.
    default: ComfyInputValue


class ComfyEmbeddedGeneration(BaseModel):
    """What an embedded output takes when Run ComfyUI workflow generates with it."""

    accepts_prompt: bool
    accepts_seed: bool
    inputs: list[ComfyPresetInput] = Field(default_factory=list)
    #: The text its prompt node was saved with, for the dialog to start from.
    prompt_text: str | None = None
    #: What its source loader takes, from a start file; null when it loads none.
    source_kind: ComfySourceKind | None = None


class ComfyPresetSummary(BaseModel):
    name: str
    modified_at: str | None = None
    #: Null when the preset could not be parsed, so the dialog leaves both fields enabled.
    accepts_prompt: bool | None = None
    accepts_seed: bool | None = None
    #: Empty for an unparseable preset too; queueing it names the fix.
    inputs: list[ComfyPresetInput] = Field(default_factory=list)
    #: True without a source loader: it makes new files instead. Null when unparseable.
    generates: bool | None = None
    #: Whether a showcase can chain LoRAs after its model; null when unparseable.
    accepts_loras: bool | None = None
    #: What its source loader takes; null for a generation preset.
    source_kind: ComfySourceKind | None = None
    #: A generation seeds its seed node, else every sampler, for source presets too.
    accepts_generation_seed: bool | None = None
    #: What an edit runs with an empty seed, shown as its placeholder; null when unknown.
    saved_seed: int | None = None


class ComfyLogsResponse(BaseModel):
    """ComfyUI's recent console output; a stopped or too-old ComfyUI is not an error here."""

    lines: list[str] = Field(default_factory=list)
    available: bool = False


class ComfyPresetTextResponse(BaseModel):
    name: str
    #: Not named ``json``: that shadows pydantic's BaseModel.
    content: str = Field(description="The preset exactly as exported from ComfyUI.")


class ComfyPresetsResponse(BaseModel):
    presets: list[ComfyPresetSummary] = Field(default_factory=list)
    #: A job may still queue while this is False.
    available: bool = False
    #: Sent even when available so the dialog can name the origin that was probed.
    base_url: str = ""


type LoraStrength = Annotated[
    float, Field(ge=-LORA_STRENGTH_LIMIT, le=LORA_STRENGTH_LIMIT, allow_inf_nan=False)
]


class ComfyShowcaseLora(_FiniteModel):
    """One LoRA in an item's own stack, beside the one being showcased."""

    #: Exactly as ComfyUI lists it, subfolder and separator included.
    name: str = Field(min_length=1)
    strength: LoraStrength = 1.0
    enabled: bool = True


class ComfyShowcaseItem(_FiniteModel):
    label: str = Field("", max_length=MAX_SHOWCASE_LABEL_LENGTH)
    #: Off keeps the item in the set without rendering it.
    enabled: bool = True
    #: Empty runs the prompt the preset was saved with.
    prompt_text: str = ""
    #: Of the LoRA being showcased; every compared LoRA runs at this strength.
    subject_strength: LoraStrength = 1.0
    loras: list[ComfyShowcaseLora] = Field(default_factory=list, max_length=MAX_SHOWCASE_ITEM_LORAS)
    #: None draws one random seed for the item, reused for every LoRA compared.
    seed: int | None = Field(None, ge=0)
    #: By custom input name; a missing name runs the value the preset was saved with.
    inputs: dict[str, ComfyInputValue] = Field(default_factory=dict)
    #: Absolute path of the start file; none runs the preset without its source loader.
    source_path: str | None = None


class ComfyShowcaseContent(BaseModel):
    """What a saved set holds: everything but the LoRA it showcases."""

    #: A stem, not a Literal: unknown names are the job's own 400.
    preset: str = ""
    items: list[ComfyShowcaseItem] = Field(default_factory=list, max_length=MAX_SHOWCASE_ITEMS)


class ComfyShowcaseJobSettings(ComfyShowcaseContent):
    """Remembered per folder, seeds included: a showcase is meant to be repeatable."""

    #: The LoRAs showcased, as ComfyUI lists them; more than one compares them.
    subject_loras: list[str] = Field(default_factory=list, max_length=MAX_SHOWCASE_SUBJECT_LORAS)
    #: Empty names the files after the preset.
    name_prefix: str = Field("", max_length=MAX_COMFY_GENERATE_PREFIX_LENGTH)
    caption_from_prompt: bool = False
    #: Lays the finished results out on one labelled grid.
    make_sheet: bool = False


class ComfyShowcaseStartRequest(JobSelectionRequest, ComfyShowcaseJobSettings):
    """``paths`` is accepted like every job's and ignored: a showcase writes new files."""


class ComfyShowcaseSet(ComfyShowcaseContent):
    """Names are unique ignoring case."""

    name: Annotated[
        str,
        StringConstraints(
            strip_whitespace=True, min_length=1, max_length=MAX_SHOWCASE_SET_NAME_LENGTH
        ),
    ]


class ComfyShowcaseSetsResponse(BaseModel):
    #: Sorted by name, ignoring case.
    sets: list[ComfyShowcaseSet] = Field(default_factory=list)


class ComfyLora(BaseModel):
    #: Exactly as ComfyUI lists it.
    name: str
    #: The file name without folder or extension.
    stem: str
    #: The training run a numbered save belongs to; the stem otherwise.
    run: str
    #: Set for AI-Toolkit's numbered saves, ``<run>_<9 digits>``.
    step: int | None = None


class ComfyLorasResponse(BaseModel):
    loras: list[ComfyLora] = Field(default_factory=list)
    available: bool = False
    #: Why the list is empty although ComfyUI answered.
    error: str | None = None


class VerifyCaptionsJobSettings(BaseModel):
    thinking: Thinking = "max"
    preserve_thinking: bool = Field(
        default=True,
        description="Keep earlier assistant reasoning in the rendered prompt.",
    )
    instruction: str = ""
    sysprompt_placement: SyspromptPlacement = Field(
        default="off",
        description="Add the folder's system prompt before or after the instruction.",
    )


class VerifyCaptionsStartRequest(JobSelectionRequest, VerifyCaptionsJobSettings):
    pass


class EditCaptionsJobSettings(BaseModel):
    thinking: Thinking = "max"
    preserve_thinking: bool = Field(
        default=True,
        description="Keep earlier assistant reasoning in the rendered prompt.",
    )
    #: Unconstrained so an empty instruction is the job's own 400.
    instruction: str = ""
    vision: bool = Field(
        default=False,
        description="Send each caption's image or video keyframes along with it.",
    )
    sysprompt_placement: SyspromptPlacement = Field(
        default="off",
        description="Add the folder's system prompt before or after the instruction.",
    )


class EditCaptionsRunSettings(EditCaptionsJobSettings):
    # Never remembered: persisting it would make "no backup" sticky.
    backup: bool = Field(
        default=True,
        description="Copy each caption into .backup before overwriting it.",
    )


class EditCaptionsStartRequest(JobSelectionRequest, EditCaptionsRunSettings):
    pass


class EditCaptionsPreviewRequest(JobSelectionRequest, EditCaptionsJobSettings):
    pass


class CaptionEditPreviewSample(BaseModel):
    name: str
    before: str
    after: str | None = None
    error: str | None = None


class EditCaptionsPreviewResponse(BaseModel):
    samples: list[CaptionEditPreviewSample] = Field(default_factory=list)


type OnFailedFiles = Literal["stop", "continue"]


class WorkflowStepBase(BaseModel):
    #: Whether the run goes on after this step finishes with some files failed. A step that
    #: fails outright, is cancelled or is interrupted always stops the run.
    on_failed_files: OnFailedFiles = "stop"


class AutoCaptionStep(WorkflowStepBase):
    job_type: Literal["auto_caption"] = "auto_caption"
    settings: AutoCaptionJobSettings = Field(default_factory=AutoCaptionJobSettings)


class StripMetadataStep(WorkflowStepBase):
    job_type: Literal["strip_metadata"] = "strip_metadata"
    settings: EmptyJobSettings = Field(default_factory=EmptyJobSettings)


class SetCaptionsStep(WorkflowStepBase):
    job_type: Literal["set_captions"] = "set_captions"
    settings: SetCaptionsRunSettings = Field(default_factory=SetCaptionsRunSettings)


class ReplaceCaptionsStep(WorkflowStepBase):
    job_type: Literal["replace_captions"] = "replace_captions"
    settings: ReplaceCaptionsRunSettings = Field(default_factory=ReplaceCaptionsRunSettings)


class FindDuplicatesStep(WorkflowStepBase):
    job_type: Literal["find_duplicates"] = "find_duplicates"
    settings: FindDuplicatesJobSettings = Field(default_factory=FindDuplicatesJobSettings)


class CheckQualityStep(WorkflowStepBase):
    job_type: Literal["check_quality"] = "check_quality"
    settings: CheckQualityJobSettings = Field(default_factory=CheckQualityJobSettings)


class BatchRenameStep(WorkflowStepBase):
    job_type: Literal["batch_rename"] = "batch_rename"
    settings: BatchRenameJobSettings = Field(default_factory=BatchRenameJobSettings)


class BackupCaptionsStep(WorkflowStepBase):
    job_type: Literal["backup_captions"] = "backup_captions"
    settings: BackupCaptionsJobSettings = Field(default_factory=BackupCaptionsJobSettings)


class RestoreCaptionsStep(WorkflowStepBase):
    job_type: Literal["restore_captions"] = "restore_captions"
    settings: EmptyJobSettings = Field(default_factory=EmptyJobSettings)


class VerifyCaptionsStep(WorkflowStepBase):
    job_type: Literal["verify_captions"] = "verify_captions"
    settings: VerifyCaptionsJobSettings = Field(default_factory=VerifyCaptionsJobSettings)


class CheckCaptionRulesStep(WorkflowStepBase):
    job_type: Literal["check_caption_rules"] = "check_caption_rules"
    settings: EmptyJobSettings = Field(default_factory=EmptyJobSettings)


class EditCaptionsStep(WorkflowStepBase):
    job_type: Literal["edit_captions"] = "edit_captions"
    settings: EditCaptionsRunSettings = Field(default_factory=EditCaptionsRunSettings)


class WatermarkStep(WorkflowStepBase):
    job_type: Literal["watermark"] = "watermark"
    settings: WatermarkJobSettings = Field(default_factory=WatermarkJobSettings)


class AutoAdjustStep(WorkflowStepBase):
    job_type: Literal["auto_adjust"] = "auto_adjust"
    settings: AutoAdjustRunSettings = Field(default_factory=AutoAdjustRunSettings)


class ResizeStep(WorkflowStepBase):
    job_type: Literal["resize"] = "resize"
    settings: ResizeRunSettings = Field(default_factory=ResizeRunSettings)


class SplitVideoStep(WorkflowStepBase):
    job_type: Literal["split_video"] = "split_video"
    settings: SplitVideoJobSettings = Field(default_factory=SplitVideoJobSettings)


class TrimVideoStep(WorkflowStepBase):
    job_type: Literal["trim_video"] = "trim_video"
    settings: TrimVideoRunSettings = Field(default_factory=TrimVideoRunSettings)


class ComfyRunStep(WorkflowStepBase):
    """Only a preset that edits files can be a step: generation makes files outside the scope."""

    job_type: Literal["comfy_run"] = "comfy_run"
    settings: ComfyEditJobSettings = Field(default_factory=ComfyEditJobSettings)


#: Each step operates on the workflow's fixed file scope.
type WorkflowStep = Annotated[
    AutoCaptionStep
    | StripMetadataStep
    | SetCaptionsStep
    | ReplaceCaptionsStep
    | FindDuplicatesStep
    | CheckQualityStep
    | BatchRenameStep
    | BackupCaptionsStep
    | RestoreCaptionsStep
    | VerifyCaptionsStep
    | CheckCaptionRulesStep
    | EditCaptionsStep
    | WatermarkStep
    | AutoAdjustStep
    | ResizeStep
    | SplitVideoStep
    | TrimVideoStep
    | ComfyRunStep,
    Field(discriminator="job_type"),
]


class Workflow(BaseModel):
    """A saved chain of jobs, run in order on one scope. Names are unique ignoring case."""

    name: Annotated[
        str,
        StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_WORKFLOW_NAME_LENGTH),
    ]
    steps: list[WorkflowStep] = Field(min_length=1, max_length=MAX_WORKFLOW_STEPS)

    @model_validator(mode="after")
    def _rename_last(self) -> Workflow:
        # A rename moves files out from under the fixed scope the later steps were handed.
        if any(step.job_type == "batch_rename" for step in self.steps[:-1]):
            raise ValueError("Rename must be the last step")
        return self


class WorkflowsResponse(BaseModel):
    #: Sorted by name, ignoring case.
    workflows: list[Workflow] = Field(default_factory=list)


class WorkflowSaveRequest(BaseModel):
    workflow: Workflow
    #: The name it was saved under, when this save renames it.
    previous_name: str | None = None


class WorkflowRunRequest(JobSelectionRequest):
    name: str


class WorkflowRunTag(BaseModel):
    """Which workflow run a job belongs to, and where in it."""

    id: str
    name: str
    #: 1-based.
    step: int
    steps: int
    on_failed_files: OnFailedFiles = "stop"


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


class JobFileResult(BaseModel):
    path: str
    name: str
    status: str
    description: str | None = None
    preview: str | None = None
    message: str | None = None
    #: Same-stem files whose shared caption this row also changed.
    shared_with: list[str] = Field(default_factory=list)


class JobResponse(BaseModel):
    id: str
    folder: str
    folder_name: str = ""
    job_type: JobType
    status: JobStatus
    total: int
    processed: int
    current_file: str | None = None
    current_name: str | None = None
    stats: dict[str, int] = Field(default_factory=dict)
    error: str | None = None
    #: ``status`` once stats are weighed: a completed job holding API errors reads as failed.
    effective_status: JobStatus = "queued"
    #: Set when the job finished cleanly but skipped work the user should know about.
    warning: str | None = None
    created_at: str
    started_at: str | None = None
    finished_at: str | None = None
    #: The ComfyUI preset name the run used.
    workflow: str | None = None
    #: Of two copies of this job, the one with the higher revision is newer.
    revision: int = 0
    #: Its caption writes can still be taken back, once, with ``POST /jobs/{id}/undo``.
    undoable: bool = False
    #: Set when the job was queued as a step of a workflow.
    workflow_run: WorkflowRunTag | None = None
    #: It writes new files instead of changing the scope's, so it counts generations.
    generates: bool = False
    #: The start request without its paths, or the workflow step's settings; ``None`` for jobs
    #: started before settings were kept. Typed by ``job_type``.
    settings: dict[str, Any] | None = None
    #: The thinking the model was sent; ``None`` until it was asked, and for jobs without a model.
    #: Can differ from the choice in ``settings``, which the model may not offer.
    thinking: Thinking | None = None
    #: Nothing failed or stopped, so the folder's next queued job may start.
    finished_cleanly: bool = False


class WorkflowRunResponse(BaseModel):
    #: The run's jobs, in step order.
    jobs: list[JobResponse]


class JobUndoFailure(BaseModel):
    path: str
    detail: str


class JobUndoResponse(BaseModel):
    restored: list[str] = Field(default_factory=list)
    #: Edited after the job, so left as they are.
    changed: list[str] = Field(default_factory=list)
    failed: list[JobUndoFailure] = Field(default_factory=list)


class JobResultsResponse(BaseModel):
    """Served separately because a finished run over a large folder is megabytes."""

    job_id: str
    results: list[JobFileResult] = Field(default_factory=list)


class JobsResponse(BaseModel):
    jobs: list[JobResponse] = Field(default_factory=list)
    #: Every queued or running job, whatever the filter.
    active_count: int = 0
    #: Jobs matching the filter, across all pages.
    total: int = 0
    #: Every change stamped below this is in ``jobs``; missing lower revisions were deleted.
    revision: int = 0


class JobDeleteResponse(BaseModel):
    deleted_count: int


#: The training apps whose runs the jobs drawer shows; each has an adapter in ``external/``.
type ExternalTrainer = Literal["ai_toolkit", "fizgig"]

#: Only runs still in flight are listed, so there are no finished states.
type ExternalJobStatus = Literal["queued", "running", "paused", "saving", "stopping"]

type TrainingSampleUnit = Literal["step", "epoch"]


class ExternalJobResponse(_FiniteModel):
    """A run in an external trainer, in DataForge's terms rather than the trainer's."""

    provider: ExternalTrainer
    #: Opaque: only the trainer's own adapter reads it back.
    id: str
    name: str
    status: ExternalJobStatus
    step: int = 0
    total_steps: int | None = None
    seconds_per_step: float | None = None
    epoch: int | None = None
    total_epochs: int | None = None
    loss: float | None = None
    #: The trainer's own words on what it is doing, shown as they are.
    info: str | None = None
    #: A display label for the base model.
    model: str | None = None
    dataset_folder: str | None = None
    dataset_folder_name: str = ""
    #: Whether stopping now keeps the training done so far.
    stop_saves_checkpoint: bool = False


class ExternalTrainerState(BaseModel):
    provider: ExternalTrainer
    available: bool


class ExternalJobsResponse(BaseModel):
    jobs: list[ExternalJobResponse] = Field(default_factory=list)
    trainers: list[ExternalTrainerState] = Field(default_factory=list)
    active_count: int = 0
    #: Shared with ``ExternalJobsEvent``: the snapshot with the higher revision is newer.
    revision: int = 0


class ExternalJobStopResponse(BaseModel):
    success: bool
    message: str | None = None


class TrainingSample(BaseModel):
    path: str
    name: str
    prompt: str = ""


class TrainingSamplesResponse(BaseModel):
    """The samples of the latest sampled step or epoch, in prompt order."""

    samples: list[TrainingSample] = Field(default_factory=list)
    unit: TrainingSampleUnit = "step"
    position: int | None = None
    available: bool = False


class TrainingLossPoint(_FiniteModel):
    """The mean loss of the steps up to ``step`` since the point before."""

    step: int
    loss: float


class TrainingLossResponse(BaseModel):
    """A run's loss by step so far, thinned to a few hundred points."""

    points: list[TrainingLossPoint] = Field(default_factory=list)
    available: bool = False


class FolderRoot(BaseModel):
    name: str
    path: str
    #: ``home`` is the home folder and ``root`` the POSIX root; the rest are drive types.
    kind: FolderRootKind
    #: A drive's volume label, or a network drive's share; absent when there is none.
    label: str | None = None


class FolderRootsResponse(BaseModel):
    home: str
    roots: list[FolderRoot] = Field(default_factory=list)


class FolderChild(BaseModel):
    name: str
    path: str
    #: A dot name, a name in `.hidden`, or the system's hidden flag; the client decides.
    hidden: bool = False


class FolderChildrenResponse(BaseModel):
    folder: str
    children: list[FolderChild] = Field(default_factory=list)


class FolderFavorite(BaseModel):
    name: str
    path: str


class FolderFavoritesOrderRequest(BaseModel):
    paths: list[str]


class FolderFavoritesResponse(BaseModel):
    favorites: list[FolderFavorite] = Field(default_factory=list)


class StarState(BaseModel):
    path: str
    #: ISO time the file was starred; ``None`` when it is not.
    starred_at: str | None = None


class StarUpdateRequest(BaseModel):
    """Each file's new star time: now to star it, an earlier one to undo an unstar."""

    stars: list[StarState] = Field(min_length=1)


class StarFailure(BaseModel):
    path: str
    detail: str


class StarUpdateResponse(BaseModel):
    stars: list[StarState] = Field(default_factory=list)
    failed: list[StarFailure] = Field(default_factory=list)


class StarredResponse(BaseModel):
    """Starred media from every folder; a folder that cannot be read keeps its stars."""

    items: list[GalleryItem] = Field(default_factory=list)
    #: Starred files in folders that cannot be read right now, such as an unplugged drive.
    unavailable_count: int = 0


class FolderOpenResponse(BaseModel):
    path: str


class FolderCreateResponse(BaseModel):
    name: str
    path: str
    file_count: int = 0
    captioned_count: int = 0
    issue_count: int = 0


class MediaOpenResponse(BaseModel):
    path: str


class PngWorkflowResponse(BaseModel):
    has_workflow: bool


class ComfyPromptText(BaseModel):
    role: ComfyPromptRole
    text: str
    node_id: str
    node_title: str | None = None
    input_name: str


class ComfyParameter(BaseModel):
    label: str
    value: str


class ComfySamplingStage(BaseModel):
    """One sampling pass on the way to an output, with the settings only it reads."""

    node_id: str
    label: str
    #: The innermost subgraph the pass sits in.
    group: str | None = None
    status: ComfyPassStatus = "ran"
    parameters: list[ComfyParameter] = Field(default_factory=list)
    loras: list[str] = Field(default_factory=list)


class ComfySharedSettings(BaseModel):
    """Settings several sampling passes read, such as the model two passes sample with."""

    #: Node ids of the passes that read them, earliest first.
    passes: list[str]
    parameters: list[ComfyParameter] = Field(default_factory=list)
    loras: list[str] = Field(default_factory=list)


class ComfyMapNode(BaseModel):
    """One box of an output's map: a pass, or a model, LoRAs, VAE, input or prompt feeding one."""

    id: str
    kind: ComfyMapNodeKind
    label: str
    #: The full text behind a short label: a prompt, a model, CLIP or VAE file or LoRA names.
    detail: list[str] = Field(default_factory=list)
    status: ComfyPassStatus = "ran"
    #: Map nodes this one hands its result to directly.
    feeds: list[str] = Field(default_factory=list)
    #: Set on a prompt box only.
    role: ComfyPromptRole | None = None
    #: Set on an input or output box: what kind of media it is.
    media: ComfyMediaKind | None = None
    #: The settings its tooltip lists, such as a Spectrum node's.
    settings: list[ComfyParameter] = Field(default_factory=list)


class ComfyOutputBranch(BaseModel):
    """One possible workflow output, named by the subgraph that fed it."""

    node_id: str
    class_type: str
    label: str
    filename_prefix: str | None = None
    filename: str | None = None
    is_preview: bool = False
    matches_filename: bool = False
    #: What about the file rules out an output whose filename matches.
    mismatches: list[ComfyMatchProperty] = Field(default_factory=list)
    prompts: list[ComfyPromptText] = Field(default_factory=list)
    #: With ``stages``, only the settings read after sampling; otherwise every setting.
    parameters: list[ComfyParameter] = Field(default_factory=list)
    loras: list[str] = Field(default_factory=list)
    #: Sampling passes, earliest first; empty when the output has one pass and it ran.
    stages: list[ComfySamplingStage] = Field(default_factory=list)
    #: Settings several passes read, one entry per set of passes; empty without ``stages``.
    shared: list[ComfySharedSettings] = Field(default_factory=list)
    #: The passes and what feeds them, earliest first; empty when nothing samples.
    map: list[ComfyMapNode] = Field(default_factory=list)
    #: Set when the output can run as a generation; always null on a preset's map.
    generation: ComfyEmbeddedGeneration | None = None


class ComfyWorkflowMapRequest(_FiniteModel):
    """A preset, or a file's own workflow, to draw as it would run with ``inputs``."""

    #: A stem, ignored when ``source`` is given.
    preset: str = ""
    source: ComfyEmbeddedSource | None = None
    #: By custom input name, as a job takes them; a value that does not fit is drawn as saved.
    inputs: dict[str, ComfyInputValue] = Field(default_factory=dict)
    #: Draws a source loader as a generation's start file; a file's own workflow always is.
    mode: ComfyRunMode | None = None
    #: Empty draws the saved prompt.
    prompt_text: str = ""
    #: None draws the saved seeds; a generation's random seed is unknown until it runs.
    seed: int | None = None
    #: Names the start file on its loader's box.
    start_path: str | None = None


class ComfyPresetMapResponse(BaseModel):
    """A preset's output as the workflow map draws it, before anything runs."""

    name: str
    #: Null when the preset cannot be parsed; ``error`` then says why.
    branch: ComfyOutputBranch | None = None
    error: str | None = None


class ComfyWorkflowPromptsResponse(BaseModel):
    """``matched_node_id`` identifies a unique filename match, not confirmed provenance."""

    has_workflow: bool
    branches: list[ComfyOutputBranch] = Field(default_factory=list)
    matched_node_id: str | None = None
    orphan_prompts: list[ComfyPromptText] = Field(default_factory=list)
    #: Whether ``/comfy-workflow/editor`` has a workflow ComfyUI would load from a paste.
    has_editor_workflow: bool = False
    #: Set when several outputs match the filename: what left only ``matched_node_id``.
    matched_by: list[ComfyMatchProperty] = Field(default_factory=list)


class ComfyEditorWorkflowResponse(BaseModel):
    """The editor-format workflow trimmed to one output, JSON text ready for the clipboard."""

    workflow: str


class AnimationInfoResponse(BaseModel):
    """Counted on demand; kept off the listing because counting walks the whole animation."""

    frame_count: int


class AnimationToMp4StateResponse(BaseModel):
    """Read before conversion so a taken name becomes a prompt rather than a silent overwrite."""

    path: str
    target: str
    target_exists: bool


class AnimationToMp4Response(_FiniteModel):
    path: str
    size: int
    modified_at: str
    frame_rate: float


class FileImportPreviewRequest(BaseModel):
    filenames: list[str] = Field(default_factory=list)


class FileImportPreviewResponse(BaseModel):
    importable: list[str] = Field(default_factory=list)
    new_files: list[str] = Field(default_factory=list)
    conflicts: list[str] = Field(default_factory=list)
    rejected: list[str] = Field(default_factory=list)


class FileImportResponse(BaseModel):
    copied: list[str] = Field(default_factory=list)
    skipped: list[str] = Field(default_factory=list)
    rejected: list[str] = Field(default_factory=list)


class MediaCleanupRequest(BaseModel):
    """Retry deleting what a deleted media file left; ``path`` is the media, now gone."""

    path: str
    files: list[str] = Field(min_length=1)


class MediaRestoreRequest(BaseModel):
    """Undo a delete: ``path`` is the media, ``files`` the rest of its ``recycled`` list."""

    path: str
    files: list[str] = Field(default_factory=list)
    #: The delete's ``starred_at``, given back to the media once it is restored.
    starred_at: str | None = None


class MediaRestoreFailure(BaseModel):
    path: str
    detail: str


class MediaRestoreResponse(BaseModel):
    restored: list[str] = Field(default_factory=list)
    #: No longer in the Recycle Bin: emptied, or too large to have been kept there.
    missing: list[str] = Field(default_factory=list)
    failed: list[MediaRestoreFailure] = Field(default_factory=list)


class RenameResponse(BaseModel):
    """Answers renaming a media file or a folder alike."""

    source: str
    destination: str


# Move and copy share these shapes; only the endpoint decides whether the source survives.
class MediaTransferPreviewRequest(BaseModel):
    paths: list[str] = Field(default_factory=list)


class MediaTransferPreviewResponse(BaseModel):
    eligible: list[str] = Field(default_factory=list)
    conflicts: list[str] = Field(default_factory=list)
    skipped: list[str] = Field(default_factory=list)


class MediaTransferRequest(BaseModel):
    paths: list[str] = Field(default_factory=list)


class MediaTransferItemResponse(BaseModel):
    source: str
    destination: str
    files: list[str] = Field(default_factory=list)


class MediaTransferFailure(BaseModel):
    path: str
    detail: str


class MediaTransferResponse(BaseModel):
    transferred: list[MediaTransferItemResponse] = Field(default_factory=list)
    skipped: list[str] = Field(default_factory=list)
    failed: list[MediaTransferFailure] = Field(default_factory=list)


#: Speed is bounded by what a browser can preview through ``playbackRate``.
MIN_EDIT_SPEED = 0.25
MAX_EDIT_SPEED = 4.0
MIN_EDIT_SCALE = 0.05
#: 0 mutes by dropping the track; 2 is a safe boost before clipping gets ugly.
MIN_EDIT_VOLUME = 0.0
MAX_EDIT_VOLUME = 2.0
MIN_TRIM_SECONDS = 0.1

#: Float noise from a normalized drag can push a full-width rect past 1.0.
CROP_BOUNDS_EPSILON = 1e-6

MAX_MASK_REGIONS = 24
MIN_MASK_STRENGTH = 0.01
MAX_MASK_STRENGTH = 0.2
#: Upper bound on single-file and timeline time coordinates (24 hours).
MAX_TIMELINE_SECONDS = 86400.0


class SizeFit(_FiniteModel):
    """A pixel budget at the frame's aspect, snapped to ``multiple``."""

    megapixels: float = Field(gt=0, le=MAX_RESIZE_MEGAPIXELS)
    multiple: int = Field(ge=1, le=MAX_RESIZE_MULTIPLE)
    mode: ResizeMode = "larger"


class EditCropRect(_FiniteModel):
    """Fractions of the source frame so ffmpeg can use ``iw``/``ih`` without ffprobe."""

    x: float = Field(0.0, ge=0.0, lt=1.0)
    y: float = Field(0.0, ge=0.0, lt=1.0)
    width: float = Field(1.0, gt=0.0, le=1.0)
    height: float = Field(1.0, gt=0.0, le=1.0)


def validated_crop(crop: EditCropRect | None) -> EditCropRect | None:
    """A full-frame rect is ``None`` so identity detection cannot disagree across the wire."""
    if crop is None:
        return None

    if crop.x + crop.width > 1.0 + CROP_BOUNDS_EPSILON:
        raise ValueError("The crop reaches past the right edge of the frame")
    if crop.y + crop.height > 1.0 + CROP_BOUNDS_EPSILON:
        raise ValueError("The crop reaches past the bottom edge of the frame")

    if crop.x == 0.0 and crop.y == 0.0 and crop.width == 1.0 and crop.height == 1.0:
        return None

    return crop


class MaskRegion(EditCropRect):
    """One rectangle of the source frame to obscure, applied before the crop."""

    mode: Literal["blur", "pixelate", "blackout"] = "blur"
    #: Fraction of the frame's shorter side, so resizing a region never changes how hard it hides.
    strength: float = Field(0.035, ge=MIN_MASK_STRENGTH, le=MAX_MASK_STRENGTH)


type AdjustTone = Annotated[float, Field(ge=-1.0, le=1.0, allow_inf_nan=False)]
type AdjustDetail = Annotated[float, Field(ge=0.0, le=1.0, allow_inf_nan=False)]


class ColorAdjust(_FiniteModel):
    """Adjust tool positions, each 0 at rest. Detail runs first, then everything else as one LUT."""

    exposure: AdjustTone = 0.0
    brilliance: AdjustTone = 0.0
    highlights: AdjustTone = 0.0
    shadows: AdjustTone = 0.0
    contrast: AdjustTone = 0.0
    brightness: AdjustTone = 0.0
    black_point: AdjustTone = 0.0
    white_point: AdjustTone = 0.0
    saturation: AdjustTone = 0.0
    vibrance: AdjustTone = 0.0
    warmth: AdjustTone = 0.0
    tint: AdjustTone = 0.0
    hue: float = Field(0.0, ge=-ADJUST_MAX_HUE, le=ADJUST_MAX_HUE)
    definition: AdjustDetail = 0.0
    noise_reduction: AdjustDetail = 0.0


class StyleEffect(_FiniteModel):
    preset: Literal[
        "vivid", "golden", "arctic", "glacier", "blue_hour", "moonlight", "faded", "cinema", "noir"
    ]
    strength: float = Field(1.0, ge=0.0, le=1.0)


class AutoAdjust(_FiniteModel):
    """What the wand last read, kept so its dial can rescale it after a reopen. Never rendered."""

    amount: float = Field(AUTO_ADJUST_DEFAULT_AMOUNT, ge=0.0, le=1.0)
    suggestion: ColorAdjust
    base: ColorAdjust | None = None


class AutoAdjustResponse(BaseModel):
    suggestion: ColorAdjust


def validated_masks(masks: list[MaskRegion]) -> list[MaskRegion]:
    """Unlike a crop, a full-frame region stands: obscuring the whole picture is a real request."""
    for mask in masks:
        if mask.x + mask.width > 1.0 + CROP_BOUNDS_EPSILON:
            raise ValueError("A blur region reaches past the right edge of the frame")
        if mask.y + mask.height > 1.0 + CROP_BOUNDS_EPSILON:
            raise ValueError("A blur region reaches past the bottom edge of the frame")

    return masks


class VideoEditSpec(_FiniteModel):
    """Applied to the untouched original in one pass; every field defaults to identity."""

    trim_start: float = Field(0.0, ge=0.0, le=MAX_TIMELINE_SECONDS)
    #: ``None`` runs to the end, so the client need not be right about a duration of ``Infinity``.
    trim_end: float | None = Field(None, gt=0.0, le=MAX_TIMELINE_SECONDS)
    masks: list[MaskRegion] = Field(default_factory=list, max_length=MAX_MASK_REGIONS)
    crop: EditCropRect | None = None
    speed: float = Field(1.0, ge=MIN_EDIT_SPEED, le=MAX_EDIT_SPEED)
    scale: float = Field(1.0, ge=MIN_EDIT_SCALE, le=1.0)
    fit: SizeFit | None = None
    #: The output's frame rate; ``None`` keeps the source's. Frames are dropped or repeated.
    frame_rate: VideoFrameRate | None = None
    #: Audio gain: 1 unchanged, 0 mutes (the track is dropped), up to 2 for a boost.
    volume: float = Field(1.0, ge=MIN_EDIT_VOLUME, le=MAX_EDIT_VOLUME)
    adjust: ColorAdjust = Field(default_factory=ColorAdjust)
    effect: StyleEffect | None = None
    auto_adjust: AutoAdjust | None = None
    #: Re-encoded to H.264 and AAC so a browser can play it, even with nothing else changed.
    transcode: bool = False

    @model_validator(mode="after")
    def _check(self) -> VideoEditSpec:
        if self.trim_end is not None:
            if self.trim_end <= self.trim_start:
                raise ValueError("The trim end must come after the trim start")
            if self.trim_end - self.trim_start < MIN_TRIM_SECONDS:
                raise ValueError(f"A trim must keep at least {MIN_TRIM_SECONDS} seconds")

        self.crop = validated_crop(self.crop)
        self.masks = validated_masks(self.masks)

        return self


class VideoEditStateResponse(_FiniteModel):
    path: str
    has_backup: bool
    #: None when no rate could be read; the editor then falls back to an assumed frame grid.
    frame_rate: float | None = None
    spec: VideoEditSpec | None


class VideoEditResponse(BaseModel):
    path: str
    size: int
    modified_at: str
    width: int | None = None
    height: int | None = None
    has_backup: bool
    #: The live file had been replaced outside DataForge and was adopted as the original.
    replaced_externally: bool = False


#: Opaque server-issued ids; a browser never names a file path for fill pixels.
FILL_ID_PATTERN = r"^[0-9a-f]{32}$"

#: ``fast`` is the Turbo LoRA on the base model; ``quality`` is the base model alone.
type FillPreset = Literal["fast", "quality"]
type FillOperationStatus = Literal[
    "waiting", "queued", "running", "succeeded", "failed", "cancelled"
]


class FillBox(BaseModel):
    """The context crop a fill was generated in, in pixels of the EXIF-oriented original."""

    left: int = Field(ge=0)
    top: int = Field(ge=0)
    width: int = Field(gt=0)
    height: int = Field(gt=0)


class ImageFill(BaseModel):
    """One kept generative fill. Its stored pixels are authoritative; the rest is provenance."""

    id: str = Field(pattern=FILL_ID_PATTERN)
    #: The fill it was generated on top of; ``None`` for one made from the bare original.
    parent_id: str | None = Field(None, pattern=FILL_ID_PATTERN)
    #: SHA-256 of the original file the chain was generated from.
    source_digest: str = Field(pattern=r"^[0-9a-f]{64}$")
    box: FillBox
    #: The size the model saw, which a large crop is scaled down to.
    inference_width: int = Field(gt=0)
    inference_height: int = Field(gt=0)
    #: What the user asked for; empty means the default background continuation.
    instruction: str = Field(max_length=MAX_FILL_INSTRUCTION_LENGTH)
    preset: FillPreset
    seed: int = Field(ge=0)
    #: Template name and content digest, for provenance only.
    workflow: str
    created_at: str


def validated_fills(fills: list[ImageFill]) -> list[ImageFill]:
    """Each fill must sit on the one before it: removing an earlier fill drops every later one."""
    parent: str | None = None
    for fill in fills:
        if fill.parent_id != parent:
            raise ValueError("The fills do not form one chain; remove the later fills first")
        parent = fill.id
    return fills


class ImageEditSpec(_FiniteModel):
    """Order is fill, mask, crop, mirror, rotate, scale, adjust, as in the frontend overlay."""

    #: Generated before everything else, so later edits never get baked into fill pixels.
    fills: list[ImageFill] = Field(default_factory=list, max_length=MAX_IMAGE_FILLS)
    masks: list[MaskRegion] = Field(default_factory=list, max_length=MAX_MASK_REGIONS)
    crop: EditCropRect | None = None
    mirror_h: bool = False
    mirror_v: bool = False
    #: Clockwise degrees, applied after the mirrors.
    rotate: Literal[0, 90, 180, 270] = 0
    #: Capped at 1: upscaling invents detail a caption would then describe.
    scale: float = Field(1.0, ge=MIN_EDIT_SCALE, le=1.0)
    fit: SizeFit | None = None
    adjust: ColorAdjust = Field(default_factory=ColorAdjust)
    effect: StyleEffect | None = None
    auto_adjust: AutoAdjust | None = None

    @model_validator(mode="after")
    def _check(self) -> ImageEditSpec:
        self.fills = validated_fills(self.fills)
        self.crop = validated_crop(self.crop)
        self.masks = validated_masks(self.masks)

        return self


class ImageEditStateResponse(BaseModel):
    path: str
    has_backup: bool
    spec: ImageEditSpec | None


class ImageEditResponse(BaseModel):
    path: str
    size: int
    modified_at: str
    width: int | None = None
    height: int | None = None
    has_backup: bool
    #: The live file had been replaced outside DataForge and was adopted as the original.
    replaced_externally: bool = False


#: A base64 PNG of a mask the size of the 24-megapixel frames the editor opens stays far below.
MAX_FILL_MASK_BASE64_LENGTH = 16 * 1024 * 1024


class ImageFillRequest(BaseModel):
    """Generate one fill on top of the draft's current chain."""

    #: The draft's kept fills, oldest first; the new fill is generated on top of the last one.
    fills: list[ImageFill] = Field(default_factory=list, max_length=MAX_IMAGE_FILLS - 1)
    #: Base64 PNG the size of the oriented original: white regenerates, black keeps.
    mask_png: str = Field(min_length=1, max_length=MAX_FILL_MASK_BASE64_LENGTH)
    #: What goes in the selection; empty continues the background, removing what was there.
    instruction: str = Field("", max_length=MAX_FILL_INSTRUCTION_LENGTH)
    preset: FillPreset
    #: Omitted for a random one; the result records the seed it used.
    seed: int | None = Field(None, ge=0, le=2**53 - 1)

    @model_validator(mode="after")
    def _check(self) -> ImageFillRequest:
        self.fills = validated_fills(self.fills)
        return self


class ImageFillOperationResponse(BaseModel):
    """One generation. Operations live in memory: after a restart the id answers 404."""

    id: str
    path: str
    status: FillOperationStatus
    preset: FillPreset
    error: str | None = None
    #: Set once it succeeded; keep it by adding it to the draft's fills.
    fill: ImageFill | None = None


class FillPresetState(BaseModel):
    preset: FillPreset
    available: bool
    #: Why it cannot run, naming what to install or configure.
    reason: str | None = None


class FillPresetsResponse(BaseModel):
    presets: list[FillPresetState]


class ComfyCandidateSidecar(_FiniteModel):
    source_name: str
    preset: str
    #: ComfyUI's queue id, not the text below.
    prompt_id: str | None = None
    seed: int | None = None
    prompt_text: str | None = None
    #: Only the custom inputs this run overrode.
    inputs: dict[str, ComfyInputValue] = Field(default_factory=dict)
    #: Written at job time, the one moment both images are already decoded.
    difference_percent: float | None = None
    #: Both sides, so review can show 24 -> 48 rather than a bare number.
    frame_rate: float | None = None
    source_frame_rate: float | None = None
    frame_count: int | None = None
    source_frame_count: int | None = None
    duration_seconds: float | None = None
    source_duration_seconds: float | None = None
    #: True only when both lengths are known and disagree; an unmeasured clip never flags.
    length_mismatch: bool = False
    #: True only when the source carried an audio track and the candidate does not.
    dropped_audio: bool = False
    created_at: str


class ComfyCandidateStateResponse(_FiniteModel):
    path: str
    candidate_path: str | None = None
    has_candidate: bool = False
    preset: str | None = None
    prompt_id: str | None = None
    seed: int | None = None
    #: Null when neither the record nor a fresh read could produce one.
    difference_percent: float | None = None
    #: Both sides, so review can show 24 -> 48 rather than a bare number.
    frame_rate: float | None = None
    source_frame_rate: float | None = None
    frame_count: int | None = None
    source_frame_count: int | None = None
    duration_seconds: float | None = None
    source_duration_seconds: float | None = None
    #: True only when both lengths are known and disagree; an unmeasured clip never flags.
    length_mismatch: bool = False
    #: True only when the source carried an audio track and the candidate does not.
    dropped_audio: bool = False
    created_at: str | None = None


class ComfyCandidateResponse(_FiniteModel):
    path: str
    accepted: bool
    size: int
    modified_at: str
    width: int | None = None
    height: int | None = None
    duration: float | None = None


class ComfyCandidateBatchRequest(BaseModel):
    paths: list[str] = Field(default_factory=list)
    keep_metadata: bool = Field(
        default=False,
        description="Accept only: give each file its original's metadata instead of ComfyUI's.",
    )


class ComfyCandidateFailure(BaseModel):
    path: str
    detail: str


class ComfyCandidateBatchResponse(BaseModel):
    """Never all-or-nothing: a locked file must not fail the rest of the batch."""

    settled: list[str] = Field(default_factory=list)
    #: No candidate is not an error.
    skipped: list[str] = Field(default_factory=list)
    failed: list[ComfyCandidateFailure] = Field(default_factory=list)


type VideoProjectSourceKind = Literal["video", "image", "audio"]
type VideoProjectTrackKind = Literal["video", "audio"]
type VideoProjectClipKind = Literal["video", "image", "audio", "title"]
#: ``fit`` letterboxes inside the canvas, ``fill`` covers it and crops the overflow.
type VideoProjectFitMode = Literal["fit", "fill"]
type VideoProjectTitleAlign = Literal["left", "center", "right"]
#: ``source`` keeps the project's own size; the others fix the short side.
type VideoProjectSizePreset = Literal["source", "480p", "720p", "1080p", "1440p", "2160p"]
type VideoProjectOrientation = Literal["landscape", "portrait", "square"]
type VideoProjectQuality = Literal["standard", "high", "small"]
#: ``limit`` caps true peaks; ``normalize`` hits the loudness target first; ``unchanged`` can clip.
type AudioLevel = Literal["unchanged", "limit", "normalize"]
#: ``changed`` means the file's size or modification time no longer matches the recorded one.
type VideoProjectSourceState = Literal["ok", "missing", "changed"]
type VideoProjectExportStatus = Literal["running", "completed", "failed", "cancelled"]
#: How a keyframe travels to the next one; ``hold`` keeps its value until the next one starts.
type VideoProjectEasing = Literal["linear", "ease_in", "ease_out", "ease_in_out", "hold"]
#: ``equal_power`` keeps the sum of a crossfade's two sides at a steady loudness.
type VideoProjectFadeCurve = Literal["linear", "equal_power"]

MAX_PROJECT_SOURCES = 500
MAX_PROJECT_CLIPS = 1000
MAX_PROJECT_TRANSITIONS = 1000
MAX_PROJECT_DIMENSION = 7680
MIN_PROJECT_DIMENSION = 16
MAX_PROJECT_FRAME_RATE = 120.0
MAX_TITLE_LENGTH = 500
MAX_PROJECT_MARKERS = 500

_PROJECT_SOURCE_EXTENSIONS: dict[str, set[str]] = {
    "video": VIDEO_PROJECT_VIDEO_EXTENSIONS,
    "image": VIDEO_PROJECT_IMAGE_EXTENSIONS,
    "audio": VIDEO_PROJECT_AUDIO_EXTENSIONS,
}

type HexColor = Annotated[str, StringConstraints(pattern=r"^#[0-9a-fA-F]{6}$")]
type ProjectId = Annotated[str, StringConstraints(min_length=1, max_length=64)]


type EqGain = Annotated[float, Field(ge=-AUDIO_EQ_MAX_DB, le=AUDIO_EQ_MAX_DB, allow_inf_nan=False)]


class AudioEffects(_FiniteModel):
    """Sound shaping, each 0 at rest. Noise reduction runs first, then the bands low to high."""

    #: Hz, 0 for off: a high-pass that removes rumble below it.
    low_cut: float = 0.0
    #: Hz, 0 for off: a low-pass that removes hiss above it.
    high_cut: float = 0.0
    #: Shelf and peak gains in dB.
    bass: EqGain = 0.0
    mid: EqGain = 0.0
    treble: EqGain = 0.0
    noise_reduction: float = Field(0.0, ge=0.0, le=1.0)

    @model_validator(mode="after")
    def _check(self) -> AudioEffects:
        if self.low_cut and not AUDIO_LOW_CUT_MIN_HZ <= self.low_cut <= AUDIO_LOW_CUT_MAX_HZ:
            raise ValueError(
                f"The low cut runs from {AUDIO_LOW_CUT_MIN_HZ:g} to {AUDIO_LOW_CUT_MAX_HZ:g} Hz"
            )
        if self.high_cut and not AUDIO_HIGH_CUT_MIN_HZ <= self.high_cut <= AUDIO_HIGH_CUT_MAX_HZ:
            raise ValueError(
                f"The high cut runs from {AUDIO_HIGH_CUT_MIN_HZ:g} to {AUDIO_HIGH_CUT_MAX_HZ:g} Hz"
            )
        return self


class AudioEditSpec(_FiniteModel):
    """Applied to the untouched original in one pass; extra fields are forbidden."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    trim_start: float = Field(0.0, ge=0.0, le=MAX_TIMELINE_SECONDS)
    #: ``None`` runs to the end.
    trim_end: float | None = Field(None, gt=0.0, le=MAX_TIMELINE_SECONDS)
    #: Seconds of the output, so a retime does not stretch them.
    fade_in: float = Field(0.0, ge=0.0, le=MAX_TIMELINE_SECONDS)
    fade_out: float = Field(0.0, ge=0.0, le=MAX_TIMELINE_SECONDS)
    fade_curve: VideoProjectFadeCurve = "equal_power"
    #: Gain: 1 unchanged, up to 2 for a boost. A file of silence is not an edit worth having.
    volume: float = Field(1.0, gt=0.0, le=MAX_EDIT_VOLUME)
    level: AudioLevel = "unchanged"
    #: Changes the length and keeps the pitch.
    speed: float = Field(1.0, ge=MIN_EDIT_SPEED, le=MAX_EDIT_SPEED)
    #: Semitones; keeps the length.
    pitch: int = Field(0, ge=-AUDIO_PITCH_MAX_SEMITONES, le=AUDIO_PITCH_MAX_SEMITONES)
    effects: AudioEffects = Field(default_factory=AudioEffects)

    @model_validator(mode="after")
    def _check(self) -> AudioEditSpec:
        if self.trim_end is not None:
            if self.trim_end <= self.trim_start:
                raise ValueError("The trim end must come after the trim start")
            kept = self.trim_end - self.trim_start
            if kept < MIN_TRIM_SECONDS:
                raise ValueError(f"A trim must keep at least {MIN_TRIM_SECONDS} seconds")
            if self.fade_in + self.fade_out > kept / self.speed + VIDEO_PROJECT_TIME_EPSILON:
                raise ValueError("The fades cannot be longer than the sound they shape")
        return self


class AudioEditStateResponse(_FiniteModel):
    path: str
    has_backup: bool
    #: Of the original, which is what the editor plays and what a trim is measured against.
    duration: float | None = None
    spec: AudioEditSpec | None


class AudioEditResponse(_FiniteModel):
    path: str
    size: int
    modified_at: str
    duration: float | None = None
    has_backup: bool
    #: The live file had been replaced outside DataForge and was adopted as the original.
    replaced_externally: bool = False


class AudioLoudnessResponse(_FiniteModel):
    #: ``None`` for silence, which loudness gating leaves out entirely.
    integrated_lufs: float | None


class VideoProjectSource(_FiniteModel):
    """A file in the project's own folder, named rather than pathed so the folder can move."""

    id: ProjectId
    name: Annotated[str, StringConstraints(min_length=1, max_length=255)]
    kind: VideoProjectSourceKind
    #: Size and mtime when the source was added or accepted, in µs (2**53 safe in a browser).
    size: int = Field(ge=0)
    modified_us: int = Field(ge=0)
    duration: float | None = Field(None, gt=0, le=MAX_TIMELINE_SECONDS)
    width: int | None = Field(None, gt=0)
    height: int | None = Field(None, gt=0)
    frame_rate: float | None = Field(None, gt=0)
    has_audio: bool = False

    @model_validator(mode="after")
    def _check_name(self) -> VideoProjectSource:
        name = self.name
        if not is_plain_filename(name):
            raise ValueError("A source name must be a plain file name in the project folder")
        suffix = Path(name).suffix.lower()
        if suffix not in _PROJECT_SOURCE_EXTENSIONS[self.kind]:
            raise ValueError(f"A {self.kind} source must name a supported {self.kind} file")
        return self


class VideoProjectTrack(_FiniteModel):
    id: ProjectId
    kind: VideoProjectTrackKind
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]
    locked: bool = False
    #: Video tracks only: a hidden track is left out of the preview and the export.
    hidden: bool = False
    #: Audio tracks only.
    muted: bool = False
    solo: bool = False
    #: Audio tracks only: multiplies every clip on the track.
    gain: float = Field(1.0, ge=MIN_EDIT_VOLUME, le=MAX_EDIT_VOLUME)
    #: Audio tracks only: while one of its clips sounds, the other tracks are ducked.
    speech: bool = False
    #: Ripple edits on other tracks move this one too; off, only linked clips follow.
    sync_lock: bool = True
    #: Display only: the lane shrinks to clip names; preview and export ignore it.
    collapsed: bool = False


class VideoProjectTransform(_FiniteModel):
    """Offsets are fractions of the canvas, measured from its center to the clip's center."""

    x: float = Field(0.0, ge=-2.0, le=2.0)
    y: float = Field(0.0, ge=-2.0, le=2.0)
    #: Multiplies the fit or fill size.
    scale: float = Field(1.0, ge=0.05, le=8.0)
    #: Clockwise degrees.
    rotation: float = Field(0.0, ge=-360.0, le=360.0)
    opacity: float = Field(1.0, ge=0.0, le=1.0)


class VideoProjectKeyframe(_FiniteModel):
    """Timeline seconds from the clip's start; may lie outside the clip after a split or trim."""

    time: float = Field(ge=-86400.0, le=86400.0)
    value: float
    #: Shapes the way from this keyframe to the next one.
    easing: VideoProjectEasing = "linear"


type KeyframeList = Annotated[
    list[VideoProjectKeyframe], Field(max_length=VIDEO_PROJECT_MAX_KEYFRAMES)
]

#: The range each animated property accepts, as its static value does.
KEYFRAME_RANGES: dict[str, tuple[float, float]] = {
    "x": (-2.0, 2.0),
    "y": (-2.0, 2.0),
    "scale": (0.05, 8.0),
    "rotation": (-360.0, 360.0),
    "opacity": (0.0, 1.0),
    "gain": (MIN_EDIT_VOLUME, MAX_EDIT_VOLUME),
    "bass": (-AUDIO_EQ_MAX_DB, AUDIO_EQ_MAX_DB),
    "mid": (-AUDIO_EQ_MAX_DB, AUDIO_EQ_MAX_DB),
    "treble": (-AUDIO_EQ_MAX_DB, AUDIO_EQ_MAX_DB),
}


class VideoProjectKeyframes(BaseModel):
    """Per property in time order; keyframes override the static value, holding at both ends."""

    x: KeyframeList = Field(default_factory=list)
    y: KeyframeList = Field(default_factory=list)
    scale: KeyframeList = Field(default_factory=list)
    rotation: KeyframeList = Field(default_factory=list)
    opacity: KeyframeList = Field(default_factory=list)
    #: Audio clips only: the gain envelope.
    gain: KeyframeList = Field(default_factory=list)
    #: Audio clips only: the EQ bands of ``audio_effects``, in dB.
    bass: KeyframeList = Field(default_factory=list)
    mid: KeyframeList = Field(default_factory=list)
    treble: KeyframeList = Field(default_factory=list)

    @model_validator(mode="after")
    def _check(self) -> VideoProjectKeyframes:
        for name, (low, high) in KEYFRAME_RANGES.items():
            keys: list[VideoProjectKeyframe] = getattr(self, name)
            for before, after in pairwise(keys):
                if after.time <= before.time + VIDEO_PROJECT_TIME_EPSILON:
                    raise ValueError(f"{name} keyframes must be apart and in time order")
            if any(not low <= key.value <= high for key in keys):
                raise ValueError(f"{name} keyframes must lie between {low} and {high}")
        return self


class VideoProjectFont(BaseModel):
    """An installed family and one of its styles, as Pillow names them; see ``system_fonts``."""

    family: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    style: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)] = (
        "Regular"
    )


class VideoProjectTitle(_FiniteModel):
    """A static text layer drawn over the full canvas."""

    text: Annotated[str, StringConstraints(max_length=MAX_TITLE_LENGTH)] = "Title"
    #: Line height as a fraction of the canvas height.
    size: float = Field(0.08, ge=0.01, le=0.5)
    color: HexColor = "#ffffff"
    align: VideoProjectTitleAlign = "center"
    #: Anchor point as fractions of the canvas; ``align`` decides which edge sits on it.
    x: float = Field(0.5, ge=0.0, le=1.0)
    y: float = Field(0.5, ge=0.0, le=1.0)
    #: Fraction of the text size; 0 draws no outline.
    outline: float = Field(0.0, ge=0.0, le=0.25)
    outline_color: HexColor = "#000000"
    #: None draws the default font, as does a family this machine does not have.
    font: VideoProjectFont | None = None


class VideoProjectClip(_FiniteModel):
    """Timeline seconds; ``source_in`` begins the take, spanning ``duration * speed``."""

    id: ProjectId
    track_id: ProjectId
    kind: VideoProjectClipKind
    #: None for titles only.
    source_id: ProjectId | None = None
    start: float = Field(ge=0.0, le=MAX_TIMELINE_SECONDS)
    #: Whole frames subtracted from each other can end a hair under the shortest length.
    duration: float = Field(
        ge=VIDEO_PROJECT_MIN_CLIP_SECONDS - VIDEO_PROJECT_TIME_EPSILON,
        le=MAX_TIMELINE_SECONDS,
    )
    source_in: float = Field(0.0, ge=0.0, le=MAX_TIMELINE_SECONDS)
    speed: float = Field(1.0, ge=MIN_EDIT_SPEED, le=MAX_EDIT_SPEED)
    #: Clips sharing a link id move, trim, split and retime together.
    link_id: ProjectId | None = None
    transform: VideoProjectTransform = Field(default_factory=VideoProjectTransform)
    crop: EditCropRect | None = None
    fit: VideoProjectFitMode = "fit"
    adjust: ColorAdjust = Field(default_factory=ColorAdjust)
    effect: StyleEffect | None = None
    #: What the wand last read, so its dial can rescale it; ``adjust`` already includes it.
    auto_adjust: AutoAdjust | None = None
    #: Audio clips only.
    gain: float = Field(1.0, ge=MIN_EDIT_VOLUME, le=MAX_EDIT_VOLUME)
    fade_in: float = Field(0.0, ge=0.0, le=MAX_TIMELINE_SECONDS)
    fade_out: float = Field(0.0, ge=0.0, le=MAX_TIMELINE_SECONDS)
    #: Audio clips only: the shape of its fades and of the crossfades it takes part in.
    fade_curve: VideoProjectFadeCurve = "equal_power"
    #: Audio clips only.
    audio_effects: AudioEffects = Field(default_factory=AudioEffects)
    title: VideoProjectTitle | None = None
    keyframes: VideoProjectKeyframes = Field(default_factory=VideoProjectKeyframes)

    @property
    def end(self) -> float:
        return self.start + self.duration

    @model_validator(mode="after")
    def _check(self) -> VideoProjectClip:
        self.crop = validated_crop(self.crop)
        if self.kind == "title":
            if self.source_id is not None or self.title is None:
                raise ValueError("A title clip carries its text and no source")
        elif self.source_id is None:
            raise ValueError(f"A {self.kind} clip needs a source")
        if self.fade_in + self.fade_out > self.duration + VIDEO_PROJECT_TIME_EPSILON:
            raise ValueError("A clip's fades cannot be longer than the clip")
        keys = self.keyframes
        if self.kind == "audio":
            if keys.x or keys.y or keys.scale or keys.rotation or keys.opacity:
                raise ValueError("Only pictures and titles animate a transform")
        elif keys.gain or keys.bass or keys.mid or keys.treble:
            raise ValueError("Only sound clips animate their sound")
        if self.effect is not None and self.kind not in ("image", "video"):
            raise ValueError("Only image and video clips carry style effects")
        if self.kind != "audio" and self.audio_effects != AudioEffects():
            raise ValueError("Only sound clips carry sound effects")
        return self


class VideoProjectTransition(BaseModel):
    """A cross-dissolve. Its length is the overlap of the two clips, never stored on its own."""

    id: ProjectId
    from_clip_id: ProjectId
    to_clip_id: ProjectId


class VideoProjectMarker(_FiniteModel):
    """A named point on the timeline, such as a beat or a shot note. Edits never move it."""

    id: ProjectId
    time: float = Field(ge=0.0, le=MAX_TIMELINE_SECONDS)
    name: Annotated[str, StringConstraints(strip_whitespace=True, max_length=80)] = ""
    note: Annotated[str, StringConstraints(max_length=500)] = ""


class VideoProjectExportSettings(BaseModel):
    #: Empty asks for the default, the project's own name.
    filename: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)] = ""
    size: VideoProjectSizePreset = "source"
    #: None follows the project's own shape.
    orientation: VideoProjectOrientation | None = None
    quality: VideoProjectQuality = "standard"
    copy_caption: bool = False
    audio_level: AudioLevel = "limit"


class VideoProjectMix(_FiniteModel):
    #: Multiplies the whole mix before the export's level stage.
    master_gain: float = Field(1.0, ge=MIN_EDIT_VOLUME, le=MAX_EDIT_VOLUME)
    #: What tracks other than speech are multiplied by while speech sounds; 1 turns it off.
    duck_gain: float = Field(0.25, ge=0.0, le=1.0)


class VideoProject(_FiniteModel):
    """Tracks top to bottom as displayed: a video track composites above those listed after it."""

    format_version: Literal[1] = 1
    id: ProjectId
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    #: Bumped by every save; a save naming an older revision is refused.
    revision: int = Field(0, ge=0)
    created_at: str
    updated_at: str
    width: int = Field(ge=MIN_PROJECT_DIMENSION, le=MAX_PROJECT_DIMENSION)
    height: int = Field(ge=MIN_PROJECT_DIMENSION, le=MAX_PROJECT_DIMENSION)
    frame_rate: float = Field(gt=0.0, le=MAX_PROJECT_FRAME_RATE)
    #: Shows in gaps, around fitted pictures and in an export's padding.
    background: HexColor = "#000000"
    #: The video the project was started from; its caption is the one an export may copy.
    initial_source_id: ProjectId | None = None
    sources: list[VideoProjectSource] = Field(default_factory=list, max_length=MAX_PROJECT_SOURCES)
    tracks: list[VideoProjectTrack] = Field(min_length=1, max_length=VIDEO_PROJECT_MAX_TRACKS)
    clips: list[VideoProjectClip] = Field(default_factory=list, max_length=MAX_PROJECT_CLIPS)
    transitions: list[VideoProjectTransition] = Field(
        default_factory=list, max_length=MAX_PROJECT_TRANSITIONS
    )
    mix: VideoProjectMix = Field(default_factory=VideoProjectMix)
    #: In time order.
    markers: list[VideoProjectMarker] = Field(default_factory=list, max_length=MAX_PROJECT_MARKERS)
    export: VideoProjectExportSettings = Field(default_factory=VideoProjectExportSettings)

    @model_validator(mode="after")
    def _check(self) -> VideoProject:
        validate_project_structure(self)
        return self


_CLIP_KINDS_BY_TRACK: dict[str, frozenset[str]] = {
    "video": frozenset({"video", "image", "title"}),
    "audio": frozenset({"audio"}),
}
_SOURCE_KINDS_BY_CLIP: dict[str, frozenset[str]] = {
    "video": frozenset({"video"}),
    "image": frozenset({"image"}),
    "audio": frozenset({"audio", "video"}),
}


def _unique(ids: list[str], what: str) -> None:
    if len(set(ids)) != len(ids):
        raise ValueError(f"Two {what} share an id")


def validate_project_structure(project: VideoProject) -> None:
    """Video overlaps only within a dissolve; see ``check_crossfades`` for sound."""
    _unique([source.id for source in project.sources], "sources")
    _unique([track.id for track in project.tracks], "tracks")
    _unique([clip.id for clip in project.clips], "clips")
    _unique([transition.id for transition in project.transitions], "transitions")
    _unique([marker.id for marker in project.markers], "markers")
    if any(b.time < a.time for a, b in pairwise(project.markers)):
        raise ValueError("Markers must be in time order")

    sources = {source.id: source for source in project.sources}
    tracks = {track.id: track for track in project.tracks}
    clips = {clip.id: clip for clip in project.clips}

    if project.initial_source_id is not None and project.initial_source_id not in sources:
        raise ValueError("The initial source is not one of the project's sources")

    for clip in project.clips:
        track = tracks.get(clip.track_id)
        if track is None:
            raise ValueError(f"Clip {clip.id} is on a track the project does not have")
        if clip.kind not in _CLIP_KINDS_BY_TRACK[track.kind]:
            raise ValueError(f"A {clip.kind} clip cannot sit on a {track.kind} track")
        if clip.source_id is not None:
            source = sources.get(clip.source_id)
            if source is None:
                raise ValueError(f"Clip {clip.id} names a source the project does not have")
            if source.kind not in _SOURCE_KINDS_BY_CLIP[clip.kind]:
                raise ValueError(f"A {clip.kind} clip cannot play a {source.kind} file")

    paired: set[frozenset[str]] = set()
    for transition in project.transitions:
        first = clips.get(transition.from_clip_id)
        second = clips.get(transition.to_clip_id)
        if first is None or second is None:
            raise ValueError("A dissolve names a clip the project does not have")
        if first.track_id != second.track_id or tracks[first.track_id].kind != "video":
            raise ValueError("A dissolve joins two clips on the same video track")
        if not (first.start < second.start < first.end - VIDEO_PROJECT_TIME_EPSILON):
            raise ValueError("A dissolve needs its second clip to overlap the end of the first")
        if second.end <= first.end:
            raise ValueError("A dissolve's second clip must run past the first")
        pair = frozenset({first.id, second.id})
        if pair in paired:
            raise ValueError("Two dissolves join the same pair of clips")
        paired.add(pair)

    by_track: dict[str, list[VideoProjectClip]] = {}
    for clip in project.clips:
        by_track.setdefault(clip.track_id, []).append(clip)
    for track_id, track_clips in by_track.items():
        ordered = sorted(track_clips, key=lambda clip: clip.start)
        if tracks[track_id].kind == "audio":
            check_crossfades(ordered, tracks[track_id].name)
            continue
        for index, clip in enumerate(ordered):
            for later in ordered[index + 1 :]:
                if later.start >= clip.end - VIDEO_PROJECT_TIME_EPSILON:
                    break
                if frozenset({clip.id, later.id}) not in paired:
                    track = tracks[clip.track_id]
                    raise ValueError(f"Two clips overlap on {track.name}")


def check_crossfades(ordered: list[VideoProjectClip], track_name: str) -> None:
    """Sound may cross-fade into the next clip, but never cover one or stack three."""
    for index, clip in enumerate(ordered):
        for later in ordered[index + 1 :]:
            if later.start >= clip.end - VIDEO_PROJECT_TIME_EPSILON:
                break
            if later is not ordered[index + 1]:
                raise ValueError(f"Three clips overlap on {track_name}")
            if later.start <= clip.start + VIDEO_PROJECT_TIME_EPSILON or later.end <= clip.end:
                raise ValueError(f"A clip on {track_name} covers another one whole")


class VideoProjectSourceStatus(BaseModel):
    source_id: str
    state: VideoProjectSourceState
    #: Where the source is looked for: the project folder joined with its name.
    path: str


class VideoProjectDocument(BaseModel):
    """A project as the editor opens it, with each source checked against the folder."""

    #: None for a project not saved yet; the first save allocates a draft name.
    path: str | None = None
    folder: str
    project: VideoProject
    sources: list[VideoProjectSourceStatus] = Field(default_factory=list)
    #: The exported video this project is the snapshot of, when opened from one.
    opened_from_export: str | None = None


class VideoProjectSummary(_FiniteModel):
    path: str
    name: str
    updated_at: str
    duration: float
    frame_rate: float
    clip_count: int
    initial_source_name: str | None = None
    #: The first video while its file exists, else the earliest video or still shown; None if none.
    thumbnail_path: str | None = None


class VideoProjectListResponse(BaseModel):
    projects: list[VideoProjectSummary] = Field(default_factory=list)


class VideoProjectSaveRequest(BaseModel):
    folder: str
    #: None saves a new draft under an allocated name.
    path: str | None = None
    #: The revision the client last read or saved; a newer one on disk refuses the save.
    base_revision: int | None = None
    project: VideoProject


class VideoProjectSaveResponse(BaseModel):
    path: str
    revision: int
    updated_at: str


class VideoProjectFontFamily(BaseModel):
    family: str
    styles: list[str]


class VideoProjectFontsResponse(BaseModel):
    families: list[VideoProjectFontFamily] = Field(default_factory=list)


class VideoProjectAutoAdjustRequest(_FiniteModel):
    """The part of a source one clip shows: its take, and its crop."""

    path: str
    start: float = Field(0.0, ge=0.0, le=MAX_TIMELINE_SECONDS)
    #: None reads to the end of the source; a still has no time and ignores both.
    end: float | None = Field(None, ge=0.0, le=MAX_TIMELINE_SECONDS)
    crop: EditCropRect | None = None

    @model_validator(mode="after")
    def _check(self) -> VideoProjectAutoAdjustRequest:
        self.crop = validated_crop(self.crop)
        return self


class VideoProjectSourceInfo(_FiniteModel):
    """What adding or relinking a file records about it."""

    path: str
    name: str
    kind: VideoProjectSourceKind
    size: int
    modified_us: int
    duration: float | None = None
    width: int | None = None
    height: int | None = None
    frame_rate: float | None = None
    has_audio: bool = False


class VideoProjectExportSpan(_FiniteModel):
    """Timeline seconds; an export of a span renders only that part of the edit."""

    start: float = Field(ge=0.0, le=MAX_TIMELINE_SECONDS)
    end: float = Field(gt=0.0, le=MAX_TIMELINE_SECONDS)

    @model_validator(mode="after")
    def _check(self) -> VideoProjectExportSpan:
        if self.end - self.start < VIDEO_PROJECT_MIN_CLIP_SECONDS:
            raise ValueError("The range to export is too short")
        return self


class VideoProjectExportRequest(BaseModel):
    folder: str
    #: The draft the export was started from, recorded for the outcome message only.
    project_path: str | None = None
    #: Frozen when the export starts: later draft edits never reach this render.
    project: VideoProject
    #: None exports the whole timeline.
    span: VideoProjectExportSpan | None = None


class VideoProjectExportState(_FiniteModel):
    id: str
    folder: str
    status: VideoProjectExportStatus
    #: 0..1 of the rendered duration.
    progress: float = 0.0
    output_path: str
    output_name: str
    project_name: str
    project_path: str | None = None
    error: str | None = None
    started_at: str
    finished_at: str | None = None
    #: Measured on the finished file; None while running or when it could not be measured.
    loudness_lufs: float | None = None
    true_peak_db: float | None = None


class VideoProjectExportsResponse(BaseModel):
    exports: list[VideoProjectExportState] = Field(default_factory=list)


class VideoProjectFrameRequest(_FiniteModel):
    """One frame of the project as the export draws it, at the project's own size."""

    folder: str
    project: VideoProject
    #: Timeline seconds; the frame showing at that time is drawn.
    time: float = Field(ge=0.0, le=MAX_TIMELINE_SECONDS)


class VideoProjectCompatibleCopyRequest(BaseModel):
    """A source video the browser cannot play, to be copied as H.264 beside it."""

    path: str


class VideoProjectGradeRequest(BaseModel):
    """A grade kept under a name; saving one under a taken name replaces it."""

    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
    adjust: ColorAdjust


class VideoProjectGrade(BaseModel):
    id: str
    name: str
    adjust: ColorAdjust
    created_at: str


class VideoProjectGradesResponse(BaseModel):
    grades: list[VideoProjectGrade] = Field(default_factory=list)


class VideoProjectVersionRequest(BaseModel):
    project: VideoProject
    label: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]


class VideoProjectVersionSummary(_FiniteModel):
    id: str
    created_at: str
    #: None for an automatic checkpoint; a named version carries the name it was saved under.
    label: str | None = None
    revision: int
    name: str
    duration: float
    clip_count: int


class VideoProjectVersionsResponse(BaseModel):
    versions: list[VideoProjectVersionSummary] = Field(default_factory=list)


class VideoProjectVersionDocument(BaseModel):
    """A stored version, with its sources checked against the folder it is restored into."""

    project: VideoProject
    sources: list[VideoProjectSourceStatus] = Field(default_factory=list)


class JobEvent(BaseModel):
    type: Literal["job"] = "job"
    job: JobResponse


class JobsRemovedEvent(BaseModel):
    """Deleted or pruned jobs; a listing older than ``revision`` that still holds them is stale."""

    type: Literal["jobs_removed"] = "jobs_removed"
    ids: list[str] = Field(default_factory=list)
    revision: int = 0


class ExternalJobsEvent(ExternalJobsResponse):
    type: Literal["external_jobs"] = "external_jobs"


class HeartbeatEvent(BaseModel):
    """A real event rather than an SSE comment, so a quiet stream still reaches ``onmessage``."""

    type: Literal["heartbeat"] = "heartbeat"


class ResyncEvent(BaseModel):
    """Frames were dropped for this stream; anything kept current by pushes must be re-read."""

    type: Literal["resync"] = "resync"


class FolderEvent(BaseModel):
    """Carries the new fingerprint, not the change; empty when the folder became unreadable."""

    type: Literal["folder"] = "folder"
    path: str
    fingerprint: str = ""


class ComfyPresetsEvent(BaseModel):
    """The presets folder changed; the client reads the list again."""

    type: Literal["comfy_presets"] = "comfy_presets"


class StarsEvent(BaseModel):
    """Files were starred or unstarred; the Starred gallery reads its listing again."""

    type: Literal["stars"] = "stars"


#: Every event is a complete snapshot, never a delta.
class VideoEditEvent(_FiniteModel):
    """Addressed to the tab that asked, not broadcast."""

    type: Literal["video_edit"] = "video_edit"
    path: str
    #: Position in the rendered output, in seconds.
    seconds: float
    #: ``None`` when the source duration was unknown.
    duration: float | None = None


class AudioEditEvent(_FiniteModel):
    """Addressed to the tab that asked, not broadcast."""

    type: Literal["audio_edit"] = "audio_edit"
    path: str
    #: Position in the rendered output, in seconds.
    seconds: float
    #: ``None`` when the source duration was unknown.
    duration: float | None = None


class VideoProjectExportEvent(BaseModel):
    """Broadcast to every tab, so an export left running in the background stays visible."""

    type: Literal["video_project_export"] = "video_project_export"
    export: VideoProjectExportState


class NotificationRecord(BaseModel):
    id: str
    message: str
    variant: NotificationVariant
    source: NotificationSource = "client"
    #: The job or video export whose outcome this reports; null for toasts the UI raised.
    job_id: str | None = None
    #: Repeats of the newest identical message raise this instead of adding a row.
    count: int = 1
    created_at: str
    read_at: str | None = None


class NotificationsResponse(BaseModel):
    notifications: list[NotificationRecord] = Field(default_factory=list)


class NotificationCreateRequest(BaseModel):
    message: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
    variant: NotificationVariant


class NotificationEvent(BaseModel):
    """Job outcomes and client toasts alike; ``source`` decides which tabs raise a toast."""

    type: Literal["notification"] = "notification"
    notification: NotificationRecord


#: Machine-readable reasons the client branches on; every other error carries ``detail`` only.
type ApiErrorCode = Literal[
    "folder_not_found",
    "media_busy",
    "caption_conflict",
    "job_undo_unavailable",
    "fill_unavailable",
]


class ApiErrorResponse(BaseModel):
    detail: str
    code: ApiErrorCode | None = None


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

#: Types no route mentions, so generate_types.py merges them in by hand.
EXTRA_WIRE_MODELS = (ServerEvent, JobType, JobStatus, ApiErrorResponse, SnippetBook)

#: Runtime-checked on the client. Only unvalidated arrivals belong here; event frames are pushed.
GUARDED_WIRE_MODELS = (ServerEvent,)
