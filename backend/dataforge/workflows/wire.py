from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints, model_validator

from dataforge.engine.wire import JobSelectionRequest, OnFailedFiles
from dataforge.library.wire import BatchRenameJobSettings
from dataforge.modules.captions.wire import (
    AutoCaptionJobSettings,
    BackupCaptionsJobSettings,
    EditCaptionsRunSettings,
    ReplaceCaptionsRunSettings,
    SetCaptionsRunSettings,
    VerifyCaptionsJobSettings,
)
from dataforge.modules.editing.wire import (
    AutoAdjustRunSettings,
    ResizeRunSettings,
    SplitVideoJobSettings,
    TrimVideoRunSettings,
    WatermarkJobSettings,
)
from dataforge.modules.generation.wire import ComfyEditJobSettings
from dataforge.modules.review.wire import CheckQualityJobSettings, FindDuplicatesJobSettings
from dataforge.workflows.constants import MAX_WORKFLOW_NAME_LENGTH, MAX_WORKFLOW_STEPS


class EmptyJobSettings(BaseModel):
    """A job with nothing to set, as a workflow step stores it."""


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
