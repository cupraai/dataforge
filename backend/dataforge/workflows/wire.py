from typing import Annotated, Any

from pydantic import BaseModel, Field, StringConstraints

from dataforge.engine.wire import JobSelectionRequest, OnFailedFiles
from dataforge.workflows.constants import MAX_WORKFLOW_NAME_LENGTH, MAX_WORKFLOW_STEPS


class EmptyJobSettings(BaseModel):
    """A job with nothing to set, as a workflow step stores it."""


class WorkflowStepBase(BaseModel):
    #: Whether the run goes on after this step finishes with some files failed. A step that
    #: fails outright, is cancelled or is interrupted always stops the run.
    on_failed_files: OnFailedFiles = "stop"


class WorkflowStep(WorkflowStepBase):
    """One saved workflow step; validated against the registered ``Catalog``."""

    job_type: str
    settings: dict[str, Any] = Field(default_factory=dict)


class Workflow(BaseModel):
    """A saved chain of jobs, run in order on one scope. Names are unique ignoring case."""

    name: Annotated[
        str,
        StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_WORKFLOW_NAME_LENGTH),
    ]
    steps: list[WorkflowStep] = Field(min_length=1, max_length=MAX_WORKFLOW_STEPS)


class WorkflowsResponse(BaseModel):
    #: Sorted by name, ignoring case.
    workflows: list[Workflow] = Field(default_factory=list)


class WorkflowSaveRequest(BaseModel):
    workflow: Workflow
    #: The name it was saved under, when this save renames it.
    previous_name: str | None = None


class WorkflowRunRequest(JobSelectionRequest):
    name: str
