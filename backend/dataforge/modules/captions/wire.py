from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

from dataforge.engine.wire import JobSelectionRequest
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


class CheckCaptionRulesJobSettings(BaseModel):
    """Lint captions takes no per-run settings; rules live in ``.captionrules``."""


class CheckCaptionRulesStartRequest(JobSelectionRequest):
    pass


class BackupCaptionsJobSettings(BaseModel):
    """Registered so every dialog job travels the same path, with no settings to remember."""


class BackupCaptionsStartRequest(JobSelectionRequest, BackupCaptionsJobSettings):
    pass


class RestoreCaptionsJobSettings(BaseModel):
    """Restore captions takes no per-run settings; backups live in ``.backup``."""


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
