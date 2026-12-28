from collections.abc import Iterable
from pathlib import Path
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints, model_validator

from dataforge.assets.constants import AUDIO_EXTENSIONS, IMAGE_EXTENSIONS, MOTION_EXTENSIONS
from dataforge.assets.wire import ProjectId, ProjectRecord, ProjectSummary
from dataforge.modules.studio.constants import (
    MAX_STUDIO_ITEMS,
    MAX_STUDIO_NAME_LENGTH,
    MAX_STUDIO_REFERENCES,
    MAX_STUDIO_TEXT_LENGTH,
    MAX_STUDIO_TITLE_LENGTH,
    MAX_STUDIO_WORKFLOWS,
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


class StudioReference(_FiniteModel):
    """A file in the project's own folder, named rather than pathed so the folder can move."""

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
    file: Annotated[str, StringConstraints(min_length=1, max_length=255)]
    description: StudioText = ""
    #: Joins every prompt, after the references of its kind that the prompt has itself.
    in_every_prompt: bool = False

    @model_validator(mode="after")
    def _check_file(self) -> StudioReference:
        if not is_plain_filename(self.file):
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


class StudioPart(_FiniteModel):
    """A heading; the prompts below it, up to the next one, belong to it."""

    type: Literal["part"] = "part"
    id: ProjectId
    name: StudioTitle = ""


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


type StudioItem = Annotated[StudioPrompt | StudioPart, Field(discriminator="type")]


def _require_distinct(values: Iterable[str], what: str) -> None:
    seen: set[str] = set()
    for value in values:
        if value in seen:
            raise ValueError(f"Two {what} of the project are both called {value}")
        seen.add(value)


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


class StudioProjectListResponse(BaseModel):
    projects: list[StudioProjectSummary] = Field(default_factory=list)


class StudioProjectSaveRequest(BaseModel):
    folder: str
    #: None saves a new project under an allocated name.
    path: str | None = None
    #: The revision the client last read or saved; a newer one on disk refuses the save.
    base_revision: int | None = None
    project: StudioProject
