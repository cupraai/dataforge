import { jobTypeLabelFor } from "@/entities/operation/jobMeta";
import type { WorkflowActions } from "@/features/operations/workflows/useWorkflowHost";
import { iconLoader2, iconWorkflow } from "@/shared/icons";
import { MenuGroup, MenuItem, MenuSeparator } from "@/shared/ui/Menu";

interface WorkflowsMenuContentProps {
  actions: WorkflowActions;
  close: () => void;
}

/** The menu beside Run job: runs a saved workflow on the current scope, or edits them. */
export function WorkflowsMenuContent({ actions, close }: WorkflowsMenuContentProps) {
  const { workflows, startingWorkflow } = actions;

  return (
    <>
      <MenuGroup label={workflows.length > 0 ? "Run a workflow" : "No workflows yet"}>
        {workflows.map((workflow) => {
          const steps = workflow.steps.map((step) => jobTypeLabelFor(step.job_type)).join(", ");
          const starting = startingWorkflow === workflow.name;
          return (
            <MenuItem
              key={workflow.name}
              icon={starting ? iconLoader2 : iconWorkflow}
              label={workflow.name}
              description={steps}
              disabled={startingWorkflow !== null}
              onSelect={() => {
                close();
                actions.onRunWorkflow(workflow.name);
              }}
            />
          );
        })}
      </MenuGroup>
      <MenuSeparator />
      <MenuItem
        label="Manage workflows..."
        onSelect={() => {
          close();
          actions.onEditWorkflows(workflows[0]?.name ?? null);
        }}
      />
    </>
  );
}
