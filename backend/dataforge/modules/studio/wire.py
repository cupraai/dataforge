from collections.abc import Iterable
from pathlib import Path
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints, model_validator

from dataforge.assets.constants import AUDIO_EXTENSIONS, IMAGE_EXTENSIONS, MOTION_EXTENSIONS
from dataforge.assets.wire import ProjectId, ProjectRecord, ProjectSummary
from dataforge.modules.studio.constants import (
    MAX_STUDIO_FILE_NAME_LENGTH,
    MAX_STUDIO_ITEMS,
    MAX_STUDIO_NAME_LENGTH,
    MAX_STUDIO_REFERENCES,
    MAX_STUDIO_TAKES_PER_RENDER,
    MAX_STUDIO_TEXT_LENGTH,
    MAX_STUDIO_TITLE_LENGTH,
    MAX_STUDIO_WORKFLOWS,
    STUDIO_DEFAULT_FILE_NAME,
)
from dataforge.platform.files.paths import is_plain_filename
from dataforge.platform.wire import ComfyInputValue, ComfyMediaKind, _FiniteModel

_REFERENCE_EXTENSIONS: dict[ComfyMediaKind, set[str]] = {
    "image": IMAGE_EXTENSIONS,
    "video": MOTION_EXTENSIONS,
    "audio": AUDIO_EXTENSIONS,
}

type StudioTitle = Annotated[str, StringConstraints(max_length=MAX_STUDIO_TITLE_LENGTH)]

type StudioText = Annotated[str, StringConstraints(max_length=MAX_STUDIO_TEXT_LENGTH)]

#: How a prompt's ``@name`` reaches the model: as the tag it numbers its references by, or as
#: words. A workflow without tags always gets words.
type StudioMentions = Literal["tag", "description"]


class StudioReference(_FiniteModel):
    """A file in the project's own folder or a folder of takes in it, so the folder can move."""

    id: ProjectId
    #: What a prompt calls it, as ``@name``.
    name: Annotated[
        str,
        StringConstraints(
            strip_whitespace=True,
            min_length=1,
            max_length=MAX_STUDIO_NAME_LENGTH,
            pattern=r"^[^@\r\n]+$",
        ),
    ]
    kind: ComfyMediaKind
    #: A file name, or ``<folder>/<file name>`` for a take.
    file: Annotated[str, StringConstraints(min_length=1, max_length=511)]
    description: StudioText = ""
    #: Joins every prompt, after the references of its kind that the prompt has itself.
    in_every_prompt: bool = False

    @model_validator(mode="after")
    def _check_file(self) -> StudioReference:
        folder, below, name = self.file.rpartition("/")
        if not is_plain_filename(name) or (below and not is_plain_filename(folder)):
            raise ValueError("A reference must be a plain file name in the project folder")
        if Path(self.file).suffix.lower() not in _REFERENCE_EXTENSIONS[self.kind]:
            raise ValueError(f"{self.file} cannot be used as {self.kind}")
        return self


class StudioWorkflow(_FiniteModel):
    """A ComfyUI preset, with the settings its prompts share."""

    id: ProjectId
    preset: Annotated[str, StringConstraints(min_length=1, max_length=255)]
    #: By input name; a name left out runs with the value the preset was saved with.
    inputs: dict[str, ComfyInputValue] = Field(default_factory=dict)
    #: The inputs that get a field on every prompt, which may override the shared value.
    per_prompt: list[str] = Field(default_factory=list)
    mentions: StudioMentions = "tag"


class StudioPart(_FiniteModel):
    """A heading; the prompts below it, up to the next one, belong to it."""

    type: Literal["part"] = "part"
    id: ProjectId
    name: StudioTitle = ""


class StudioTakeChoice(_FiniteModel):
    """A take picked to stand for its prompt, until one newer than all there were is rendered."""

    take_id: ProjectId
    #: The number of the newest take when it was picked.
    newest: int = Field(ge=1)


class StudioPrompt(_FiniteModel):
    type: Literal["prompt"] = "prompt"
    id: ProjectId
    workflow_id: ProjectId
    title: StudioTitle = ""
    text: StudioText = ""
    #: Reference ids by the preset's loader names; a name left out is an empty slot.
    references: dict[str, ProjectId] = Field(default_factory=dict)
    #: By input name; a name left out takes the workflow's value.
    inputs: dict[str, ComfyInputValue] = Field(default_factory=dict)
    #: None shows the newest take.
    chosen_take: StudioTakeChoice | None = None


type StudioItem = Annotated[StudioPrompt | StudioPart, Field(discriminator="type")]


def _require_distinct(values: Iterable[str], what: str) -> None:
    seen: set[str] = set()
    for value in values:
        if value in seen:
            raise ValueError(f"Two {what} of the project are both called {value}")
        seen.add(value)


class StudioOutput(_FiniteModel):
    """What a render writes into the folder named like the project."""

    takes: int = Field(1, ge=1, le=MAX_STUDIO_TAKES_PER_RENDER)
    #: With the fields of ``STUDIO_FILE_NAME_FIELDS``; the take's number follows it.
    file_name: Annotated[str, StringConstraints(max_length=MAX_STUDIO_FILE_NAME_LENGTH)] = (
        STUDIO_DEFAULT_FILE_NAME
    )
    #: Writes the prompt beside each take as its caption.
    caption: bool = False


class StudioProject(ProjectRecord):
    """A story: references, prompts in parts, and the workflows that render them."""

    workflows: list[StudioWorkflow] = Field(min_length=1, max_length=MAX_STUDIO_WORKFLOWS)
    references: list[StudioReference] = Field(
        default_factory=list, max_length=MAX_STUDIO_REFERENCES
    )
    #: In story order.
    items: list[StudioItem] = Field(default_factory=list, max_length=MAX_STUDIO_ITEMS)
    #: Added to every prompt, such as a style.
    shared_text: StudioText = ""
    output: StudioOutput = Field(default_factory=StudioOutput)

    @model_validator(mode="after")
    def _check(self) -> StudioProject:
        workflow_ids = [workflow.id for workflow in self.workflows]
        reference_ids = [reference.id for reference in self.references]
        _require_distinct(workflow_ids, "workflows")
        _require_distinct(reference_ids, "references")
        _require_distinct((item.id for item in self.items), "prompts or parts")
        # A prompt names a reference in any case.
        _require_distinct((entry.name.lower() for entry in self.references), "references")
        for item in self.items:
            if item.type == "part":
                continue
            if item.workflow_id not in workflow_ids:
                raise ValueError("A prompt uses a workflow the project does not have")
            if not set(item.references.values()) <= set(reference_ids):
                raise ValueError("A prompt uses a reference the project does not have")
        return self


class StudioProjectDocument(BaseModel):
    path: str
    folder: str
    project: StudioProject


class StudioProjectSummary(ProjectSummary):
    prompt_count: int
    #: Prompts that are new, changed since their take, or failed.
    to_render_count: int = 0


class StudioProjectListResponse(BaseModel):
    projects: list[StudioProjectSummary] = Field(default_factory=list)


class StudioProjectSaveRequest(BaseModel):
    folder: str
    #: None saves a new project under an allocated name.
    path: str | None = None
    #: The revision the client last read or saved; a newer one on disk refuses the save.
    base_revision: int | None = None
    project: StudioProject


class StudioTakeReference(_FiniteModel):
    """A reference as a take was made with it."""

    id: ProjectId
    name: str
    file: str
    #: Null for a file that was not there.
    size: int | None = None
    modified_at: str | None = None


class StudioRecipe(_FiniteModel):
    """What a prompt runs with. A take with another one has changed since."""

    preset: str
    #: A reference sent as a tag is written ``@<id>``: its name and number do not matter then.
    text: str
    shared_text: str = ""
    #: By the preset's loader names, without the empty ones.
    references: dict[str, StudioTakeReference] = Field(default_factory=dict)
    #: Every input of the preset, with the value it was saved with where none was entered.
    inputs: dict[str, ComfyInputValue] = Field(default_factory=dict)
    #: The one entered; null runs a new seed each time.
    seed: int | None = None


class StudioTakePrompt(_FiniteModel):
    """A take's prompt as it was written, to go back to."""

    text: str
    #: What each reference that the text names was called then, by its id.
    names: dict[str, str] = Field(default_factory=dict)
    #: The prompt's own references, by the preset's loader names.
    references: dict[str, ProjectId] = Field(default_factory=dict)


class StudioTakeRecord(_FiniteModel):
    """Saved beside a rendered file, as ``<file name>.take.json``."""

    format_version: Literal[1] = 1
    id: ProjectId
    project_id: ProjectId
    prompt_id: ProjectId
    #: Counts up per prompt.
    number: int = Field(ge=1)
    created_at: str
    #: How long ComfyUI took.
    seconds: float | None = None
    seed: int | None = None
    #: The prompt as it was sent.
    text: str
    recipe: StudioRecipe
    #: Null for a take from before it was kept.
    prompt: StudioTakePrompt | None = None


class StudioTextRequest(BaseModel):
    """Asks what a prompt would send now, for a project as it is being edited."""

    folder: str
    project: StudioProject
    prompt_id: ProjectId


class StudioTextResponse(BaseModel):
    text: str


class StudioRenderRequest(BaseModel):
    """One prompt starts after the one ComfyUI is on; several wait in line as a job."""

    path: str
    prompt_ids: list[ProjectId] = Field(min_length=1, max_length=MAX_STUDIO_ITEMS)


class StudioVideoProjectRequest(BaseModel):
    path: str


class StudioVideoProjectResponse(BaseModel):
    """The video editor project made of a story's takes."""

    path: str
    #: The names of the takes that the video editor cannot use.
    skipped: list[str] = Field(default_factory=list)


class StudioRenderSettings(BaseModel):
    project_path: str
    prompt_ids: list[ProjectId] = Field(min_length=1, max_length=MAX_STUDIO_ITEMS)


class StudioRender(BaseModel):
    """A prompt that is waiting to be rendered, or being rendered."""

    project_path: str
    prompt_id: ProjectId
    #: The job or single run it belongs to.
    run_id: str
    #: False while it waits its turn.
    running: bool = False
    started_at: str | None = None
    #: What ComfyUI's progress stands at; null until it samples.
    step: int | None = None
    steps: int | None = None


class StudioFailure(BaseModel):
    """Why a prompt's last render made nothing."""

    prompt_id: ProjectId
    message: str
    failed_at: str
