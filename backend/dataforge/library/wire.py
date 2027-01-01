from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from dataforge.assets.wire import FolderRoot, MediaType
from dataforge.library.constants import DEFAULT_GALLERY_SORT
from dataforge.modules.captions.wire import CaptionReadError, CaptionSidecarExtension, CaptionStatus
from dataforge.modules.models.wire import ModelKind
from dataforge.modules.review.wire import QualityFinding
from dataforge.platform.wire import _FiniteModel

#: The suffix never crosses the wire; the backend resolves the filename.
type SidecarKind = Literal["issue", "duplicate", "quality", "empty_caption"]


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


class GalleryItemFile(_FiniteModel):
    name: str
    path: str
    media_type: MediaType
    width: int | None = None
    height: int | None = None
    #: Empty for stills, GIFs, non-MP4-family containers, and audio mutagen cannot read.
    duration: float | None = None
    #: Average video frame rate from fast MP4-family header scan; ``None`` elsewhere.
    frame_rate: float | None = None
    #: Present on MP4-family videos from fast header scan; ``None`` for other containers/media.
    has_audio: bool | None = None
    size: int | None = None
    #: Filesystem creation time; unknown when the filesystem does not expose birthtime.
    created_at: str | None = None
    modified_at: str | None = None
    #: ``#rrggbb`` average of the thumbnail last served for this exact file; ``None`` until then.
    placeholder_color: str | None = None
    #: When the file was starred; ``None`` when it is not.
    starred_at: str | None = None


class GalleryItemCaption(BaseModel):
    description: str | None = None
    has_description: bool = False
    has_caption_file: bool = False
    status: CaptionStatus = "none"
    #: What a caption save must name as its base; ``None`` when there is no file to replace.
    revision: str | None = None
    read_error: CaptionReadError | None = None
    extension: CaptionSidecarExtension | None = None


class GalleryItemEdit(BaseModel):
    has_backup: bool = False
    #: The Watermark job wrote a same-named copy into the ``watermarked`` child directory.
    has_watermarked_copy: bool = False


class GalleryItemReview(BaseModel):
    issue_fixes: list[str] = Field(default_factory=list)
    rule_findings: list[str] = Field(default_factory=list)
    has_issue_file: bool = False
    #: The ``caption.revision`` each source's findings describe; ``None`` when unknown.
    issue_fixes_revision: str | None = None
    rule_findings_revision: str | None = None
    #: Group membership comes from ``/api/duplicates``, never from the item.
    duplicate_group: str | None = None
    has_duplicate_file: bool = False
    #: Check quality's findings for the file as it is now; a changed file has none until rerun.
    quality_findings: list[QualityFinding] = Field(default_factory=list)


class GalleryItemCandidate(BaseModel):
    #: Staging is a child directory, so this is not answered from ``scan.files``.
    has_candidate: bool = False
    #: The staged filename, which differs from this item's whenever the source is not a PNG.
    name: str | None = None
    #: The ComfyUI preset that made it; ``None`` without a readable record.
    preset: str | None = None


class GalleryItemModel(BaseModel):
    #: Models only, read from the header; ``None`` for an unreadable header or unknown layout.
    kind: ModelKind | None = None


class GalleryItem(_FiniteModel):
    file: GalleryItemFile
    caption: GalleryItemCaption = Field(default_factory=GalleryItemCaption)
    edit: GalleryItemEdit = Field(default_factory=GalleryItemEdit)
    review: GalleryItemReview = Field(default_factory=GalleryItemReview)
    candidate: GalleryItemCandidate = Field(default_factory=GalleryItemCandidate)
    model: GalleryItemModel = Field(default_factory=GalleryItemModel)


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
    revision: int
    changed: list[GalleryItem] = Field(default_factory=list)
    removed: list[str] = Field(default_factory=list)
    stale_subfolders: list[str] = Field(default_factory=list)
    #: Staged media files in ``staging/`` with no matching source file in this folder.
    orphaned_candidate_count: int = 0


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
    #: Staged media files in ``staging/`` with no matching source file in this folder.
    orphaned_candidate_count: int = 0
    revision: int = 0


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


class BatchRenameJobSettings(BaseModel):
    stem: str = ""
    # Unconstrained so an out-of-range number is the job's own 400.
    start_number: int = 1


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


class FolderEvent(BaseModel):
    """Carries the new snapshot revision; ``None`` when the folder became unreadable."""

    type: Literal["folder"] = "folder"
    path: str
    revision: int | None = None
