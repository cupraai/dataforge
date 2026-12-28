"""Saved workflows: named job chains with settings, shared by every folder."""

from __future__ import annotations

from collections.abc import Sequence

from pydantic import ValidationError

from dataforge.engine.catalog_slot import maybe_default_catalog
from dataforge.engine.operation import Catalog
from dataforge.platform.preferences import JsonPreference
from dataforge.workflows.constants import MAX_WORKFLOWS
from dataforge.workflows.wire import Workflow, WorkflowsResponse, WorkflowStep

WORKFLOWS_KEY = "workflows"

_store: JsonPreference[WorkflowsResponse] = JsonPreference(
    WORKFLOWS_KEY, WorkflowsResponse, list_field=("workflows", Workflow)
)


class TooManyWorkflowsError(ValueError):
    pass


class WorkflowNameTakenError(ValueError):
    pass


class WorkflowValidationError(ValueError):
    pass


def validate_workflow_steps(steps: Sequence[WorkflowStep], catalog: Catalog) -> None:
    """Validate workflow steps strictly through ``catalog`` metadata and step schemas."""
    if not steps:
        raise WorkflowValidationError("A workflow needs at least one step")
    last_index = len(steps) - 1
    for index, step in enumerate(steps):
        op = catalog.maybe_get(step.job_type)
        if op is None or op.step_settings is None:
            label = op.label if op is not None else step.job_type
            raise WorkflowValidationError(f"{label} cannot be used as a workflow step")
        if op.step_last and index != last_index:
            raise WorkflowValidationError(f"{op.label} must be the last step")
        disallowed = step.settings.model_fields_set - set(op.step_settings.model_fields)
        if disallowed:
            joined = ", ".join(sorted(disallowed))
            raise WorkflowValidationError(f"{op.label} step settings do not accept: {joined}")
        try:
            validated_step = op.step_settings.model_validate(step.settings.model_dump())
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


def _name_key(workflow: Workflow) -> str:
    return workflow.name.casefold()


def _sorted(workflows: list[Workflow]) -> WorkflowsResponse:
    ordered: list[Workflow] = sorted(workflows, key=_name_key)
    return WorkflowsResponse(workflows=ordered)


def list_workflows() -> WorkflowsResponse:
    return _store.get()


def find_workflow(name: str) -> Workflow | None:
    key = name.strip().casefold()
    return next((saved for saved in _store.get().workflows if _name_key(saved) == key), None)


def save_workflow(
    workflow: Workflow,
    previous_name: str | None = None,
    *,
    catalog: Catalog | None = None,
) -> WorkflowsResponse:
    """Validate steps against ``catalog``, then add or replace ``previous_name``."""
    resolved_catalog = catalog if catalog is not None else maybe_default_catalog()
    if resolved_catalog is not None:
        validate_workflow_steps(workflow.steps, resolved_catalog)

    key = _name_key(workflow)
    replaced = (previous_name or workflow.name).strip().casefold()

    def apply(current: WorkflowsResponse) -> WorkflowsResponse:
        saved = current.workflows
        if key != replaced and any(_name_key(other) == key for other in saved):
            raise WorkflowNameTakenError(f'A workflow named "{workflow.name}" already exists')
        others = [other for other in saved if _name_key(other) not in {key, replaced}]
        if len(others) >= MAX_WORKFLOWS:
            raise TooManyWorkflowsError(
                f"At most {MAX_WORKFLOWS} workflows can be saved. Delete one first."
            )
        return _sorted([*others, workflow])

    return _store.modify(apply)


def delete_workflow(name: str) -> WorkflowsResponse:
    """Removing an unsaved name changes nothing."""
    key = name.strip().casefold()
    return _store.modify(
        lambda current: _sorted([kept for kept in current.workflows if _name_key(kept) != key])
    )
