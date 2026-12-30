"""Saved workflows: named job chains with settings, shared by every folder."""

from __future__ import annotations

from collections.abc import Sequence

from pydantic import BaseModel, ValidationError

from dataforge.engine.operation import Catalog
from dataforge.engine.wire import OnFailedFiles
from dataforge.platform.db import Database
from dataforge.platform.preferences import JsonPreference
from dataforge.workflows.constants import MAX_WORKFLOWS
from dataforge.workflows.wire import Workflow, WorkflowsResponse, WorkflowStep

WORKFLOWS_KEY = "workflows"

# Retired step keys kept out of loaded workflows so pre-existing records stay runnable.
_RETIRED_STEP_KEYS: dict[str, frozenset[str]] = {
    "auto_caption": frozenset({"preserve_thinking"}),
    "verify_captions": frozenset({"preserve_thinking"}),
    "edit_captions": frozenset({"preserve_thinking"}),
}

_store: JsonPreference[WorkflowsResponse] = JsonPreference(
    WORKFLOWS_KEY, WorkflowsResponse, list_field=("workflows", Workflow)
)


class TooManyWorkflowsError(ValueError):
    pass


class WorkflowNameTakenError(ValueError):
    pass


class WorkflowValidationError(ValueError):
    pass


def validate_workflow_steps(
    steps: Sequence[WorkflowStep], catalog: Catalog
) -> list[tuple[str, BaseModel, OnFailedFiles]]:
    """Validate workflow steps strictly through ``catalog`` metadata and step schemas."""
    if not steps:
        raise WorkflowValidationError("A workflow needs at least one step")
    validated: list[tuple[str, BaseModel, OnFailedFiles]] = []
    last_index = len(steps) - 1
    for index, step in enumerate(steps):
        op = catalog.maybe_get(step.job_type)
        if op is None or op.step_settings is None:
            label = op.label if op is not None else step.job_type
            raise WorkflowValidationError(f"{label} cannot be used as a workflow step")
        if op.step_last and index != last_index:
            raise WorkflowValidationError(f"{op.label} must be the last step")
        disallowed = set(step.settings) - set(op.step_settings.model_fields)
        if disallowed:
            joined = ", ".join(sorted(disallowed))
            raise WorkflowValidationError(f"{op.label} step settings do not accept: {joined}")
        try:
            validated_step = op.step_settings.model_validate(step.settings)
            step_data = validated_step.model_dump()
            validated_run = op.settings.model_validate(
                {key: value for key, value in step_data.items() if key in op.settings.model_fields}
            )
        except ValidationError as error:
            raise WorkflowValidationError(str(error)) from error
        if op.generates(validated_run):
            raise WorkflowValidationError(
                f"{op.label} generates new files and cannot be used as a workflow step"
            )
        validated.append((step.job_type, validated_step, step.on_failed_files))
    return validated


def _name_key(workflow: Workflow) -> str:
    return workflow.name.casefold()


def _sorted(workflows: list[Workflow]) -> WorkflowsResponse:
    ordered: list[Workflow] = sorted(workflows, key=_name_key)
    return WorkflowsResponse(workflows=ordered)


def _strip_retired_step_settings(step: WorkflowStep) -> WorkflowStep:
    retired = _RETIRED_STEP_KEYS.get(step.job_type)
    if not retired or not (retired & step.settings.keys()):
        return step
    return step.model_copy(
        update={"settings": {k: v for k, v in step.settings.items() if k not in retired}}
    )


def _clean_workflows(response: WorkflowsResponse) -> WorkflowsResponse:
    return response.model_copy(
        update={
            "workflows": [
                workflow.model_copy(
                    update={"steps": [_strip_retired_step_settings(s) for s in workflow.steps]}
                )
                for workflow in response.workflows
            ]
        }
    )


def list_workflows(db: Database) -> WorkflowsResponse:
    return _clean_workflows(_store.get(db))


def find_workflow(db: Database, name: str) -> Workflow | None:
    key = name.strip().casefold()
    return next(
        (saved for saved in list_workflows(db).workflows if _name_key(saved) == key),
        None,
    )


def save_workflow(
    db: Database,
    workflow: Workflow,
    previous_name: str | None = None,
    *,
    catalog: Catalog | None = None,
) -> WorkflowsResponse:
    """Validate steps against ``catalog``, then add or replace ``previous_name``."""
    if catalog is not None:
        normalized = validate_workflow_steps(workflow.steps, catalog)
        workflow = workflow.model_copy(
            update={
                "steps": [
                    WorkflowStep(
                        job_type=job_type,
                        settings=validated_step.model_dump(mode="json"),
                        on_failed_files=on_failed,
                    )
                    for job_type, validated_step, on_failed in normalized
                ]
            }
        )

    key = _name_key(workflow)
    replaced = (previous_name or workflow.name).strip().casefold()

    def apply(current: WorkflowsResponse) -> WorkflowsResponse:
        saved = _clean_workflows(current).workflows
        if key != replaced and any(_name_key(other) == key for other in saved):
            raise WorkflowNameTakenError(f'A workflow named "{workflow.name}" already exists')
        others = [other for other in saved if _name_key(other) not in {key, replaced}]
        if len(others) >= MAX_WORKFLOWS:
            raise TooManyWorkflowsError(
                f"At most {MAX_WORKFLOWS} workflows can be saved. Delete one first."
            )
        return _sorted([*others, workflow])

    return _store.modify(db, apply)


def delete_workflow(db: Database, name: str) -> WorkflowsResponse:
    """Removing an unsaved name changes nothing."""
    key = name.strip().casefold()
    return _store.modify(
        db,
        lambda current: _sorted(
            [kept for kept in _clean_workflows(current).workflows if _name_key(kept) != key]
        ),
    )
