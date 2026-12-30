from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

from dataforge.assets.wire import MediaType
from dataforge.modules.captions.constants import (
    MAX_SAVED_SNIPPET_NAME_LENGTH,
    MAX_SAVED_SNIPPET_TEXT_LENGTH,
)
from dataforge.platform.wire import Thinking

#: ``no_caption`` is a job stat key, not one of these; ``unreadable`` is never offered as empty.
type CaptionStatus = Literal["none", "empty", "text", "unreadable"]

#: ``encoding``: not UTF-8. ``access``: could not be opened, perhaps held by another program.
type CaptionReadError = Literal["encoding", "access"]

#: Which file holds the caption: ``.txt`` wins when both exist.
type CaptionSidecarExtension = Literal[".txt", ".json"]

#: Where a caption job writes: the whole caption, or an Ideogram JSON caption's description.
type CaptionFormat = Literal["text", "ideogram"]

#: Where a caption job puts the folder's .sysprompt, relative to the user's own text.
type SyspromptPlacement = Literal["off", "before", "after"]

#: ``prepend`` and ``append`` ignore the search term.
type CaptionReplaceMode = Literal["replace", "prepend", "append"]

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


class AutoCaptionJobSettings(BaseModel):
    thinking: Thinking = "max"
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


class SetCaptionsJobSettings(BaseModel):
    caption: str = ""
    caption_format: CaptionFormat = Field(
        default="text",
        description="Write prose, or write it as an Ideogram 4 JSON caption's description.",
    )


class SetCaptionsRunSettings(SetCaptionsJobSettings):
    # Never remembered: overwriting must be re-chosen every run.
    overwrite: bool = False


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


class CheckCaptionRulesJobSettings(BaseModel):
    """Lint captions takes no per-run settings; rules live in ``.captionrules``."""


class BackupCaptionsJobSettings(BaseModel):
    """Registered so every dialog job travels the same path, with no settings to remember."""


class BackupCaptionsRunSettings(BackupCaptionsJobSettings):
    # Never remembered: overwriting existing backups must be re-chosen every run.
    overwrite: bool = False


class RestoreCaptionsJobSettings(BaseModel):
    """Restore captions takes no per-run settings; backups live in ``.backup``."""


type CaptionBackupEntryKind = Literal["changed", "missing", "unreadable"]


class CaptionBackupSummaryResponse(BaseModel):
    """Folder-wide ``.backup/`` count and timestamp without reading caption contents."""

    exists: bool
    total: int = 0
    updated_at: str | None = None


class CaptionBackupCompareRequest(BaseModel):
    """Scope and optional search filter for comparing backed-up captions."""

    paths: list[str] | None = None
    query: str = ""


class CaptionBackupCompareEntry(BaseModel):
    """Lightweight manifest row for one differing backed-up caption."""

    name: str
    #: The media file, for its thumbnail; ``version`` busts the browser cache when it changes.
    path: str
    kind: CaptionBackupEntryKind
    media_type: MediaType
    version: str | None = None
    error: str | None = None
    #: False only when the backup sidecar itself cannot be read.
    can_restore: bool = True


class CaptionBackupCompareResponse(BaseModel):
    """Scope-wide backup counts plus lightweight rows matching ``query``."""

    total: int = 0
    changed: int = 0
    missing: int = 0
    unreadable: int = 0
    unchanged: int = 0
    orphaned: int = 0
    #: Newest backup sidecar timestamp in ISO UTC, when any backup file was read.
    updated_at: str | None = None
    items: list[CaptionBackupCompareEntry] = Field(default_factory=list)


class CaptionBackupDiffResponse(BaseModel):
    """Full current and backed-up caption text for comparing a single media file."""

    name: str
    path: str
    version: str | None = None
    #: ``None`` when the file has no readable caption, so a restore creates or repairs it.
    current: str | None = None
    backup: str | None = None
    current_extension: CaptionSidecarExtension | None = None
    backup_extension: CaptionSidecarExtension | None = None
    #: Active caption revision: restoring this file replaces only what was compared.
    revision: str | None = None
    backup_updated_at: str | None = None
    error: str | None = None
    can_restore: bool = True


class CaptionBackupRestoreOneRequest(BaseModel):
    """Revision guard when restoring a single caption from ``.backup/``."""

    base_revision: str | None = None


class VerifyCaptionsJobSettings(BaseModel):
    thinking: Thinking = "max"
    instruction: str = ""
    sysprompt_placement: SyspromptPlacement = Field(
        default="off",
        description="Add the folder's system prompt before or after the instruction.",
    )


class EditCaptionsJobSettings(BaseModel):
    thinking: Thinking = "max"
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


class CaptionEditPreviewSample(BaseModel):
    name: str
    before: str
    after: str | None = None
    error: str | None = None


class EditCaptionsPreviewResponse(BaseModel):
    samples: list[CaptionEditPreviewSample] = Field(default_factory=list)
