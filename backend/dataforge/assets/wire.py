from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

from dataforge.platform.wire import _FiniteModel

#: GIF renders as ``<img>``; ``model`` is a weights file, never captioned or shown as media.
type MediaType = Literal["image", "video", "gif", "audio", "model"]

#: Where a folder tree starts: ``home``, the POSIX ``root``, or a Windows drive by its type.
type FolderRootKind = Literal["home", "root", "fixed", "removable", "network", "optical", "ram"]


type ProjectId = Annotated[str, StringConstraints(min_length=1, max_length=64)]


class ProjectRecord(_FiniteModel):
    """What every kind of project file holds, for ``assets/project_files.py`` to save it."""

    format_version: Literal[1] = 1
    id: ProjectId
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    #: Bumped by every save; a save naming an older revision is refused.
    revision: int = Field(0, ge=0)
    created_at: str
    updated_at: str


class ProjectSummary(_FiniteModel):
    """What every list of projects shows."""

    path: str
    name: str
    updated_at: str
    #: The first picture or video of the project whose file still exists; None if there is none.
    thumbnail_path: str | None = None


class ProjectSaveResponse(BaseModel):
    path: str
    revision: int
    updated_at: str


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


#: Which pictured files a folder card's mosaic shows; ``starred`` shows only starred ones.
type FolderCoverOrder = Literal["oldest", "newest", "starred"]


class ThumbnailCacheStats(BaseModel):
    directory: str
    file_count: int
    size_bytes: int


class ThumbnailCacheCleared(BaseModel):
    removed_files: int
    freed_bytes: int


#: How small a picture change still counts as a new scene.
type SceneSensitivity = Literal["low", "medium", "high"]


class FolderRoot(BaseModel):
    name: str
    path: str
    #: ``home`` is the home folder and ``root`` the POSIX root; the rest are drive types.
    kind: FolderRootKind
    #: A drive's volume label, or a network drive's share; absent when there is none.
    label: str | None = None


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


class MediaOpenResponse(BaseModel):
    path: str


class AnimationInfoResponse(BaseModel):
    """Counted on demand; kept off the listing because counting walks the whole animation."""

    frame_count: int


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


class StarsEvent(BaseModel):
    """Files were starred or unstarred; the Starred gallery reads its listing again."""

    type: Literal["stars"] = "stars"
