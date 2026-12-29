import {
  createWorkflowRunCommands,
  MANAGE_WORKFLOWS_COMMAND,
} from "@/features/operations/operationCommands";
import type { WorkflowActions } from "@/entities/operation/automationActions";
import { resolveCommand } from "@/shared/commands/command";
import { iconLoader2 } from "@/shared/icons";
import { MenuGroup, MenuItem, MenuSeparator } from "@/shared/ui/Menu";

interface WorkflowsMenuContentProps {
  actions: WorkflowActions;
  hasFolder?: boolean;
  close: () => void;
}

const MENU_START_AVAILABILITY = {
  syspromptApplies: true,
  hasCaptionBackup: true,
  comfyRunPresetsAvailable: true,
  comfyShowcasePresetsAvailable: true,
};

/** The menu beside Run job: runs a saved workflow on the current scope, or edits them. */
export function WorkflowsMenuContent({
  actions,
  hasFolder = true,
  close,
}: WorkflowsMenuContentProps) {
  const { workflows, startingWorkflow } = actions;
  const workflowContext = {
    startContext: {
      hasFolder,
      starting: startingWorkflow !== null,
      itemCount: 1,
      availability: MENU_START_AVAILABILITY,
    },
    onRunWorkflow: actions.onRunWorkflow,
  };
  const workflowRows = createWorkflowRunCommands(workflows).flatMap((command) => {
    const resolved = resolveCommand(command, workflowContext);
    return resolved ? [{ command, resolved }] : [];
  });
  const manageCommand = resolveCommand(MANAGE_WORKFLOWS_COMMAND, {
    workflows,
    onEditWorkflows: actions.onEditWorkflows,
  });

  return (
    <>
      <MenuGroup label={workflowRows.length > 0 ? "Run a workflow" : "No workflows yet"}>
        {workflowRows.map(({ command, resolved }) => {
          const starting = startingWorkflow === command.workflow.name;
          return (
            <MenuItem
              key={command.id}
              icon={starting ? iconLoader2 : resolved.icon}
              label={command.workflow.name}
              description={command.menuDescription}
              disabled={resolved.disabled}
              onSelect={() => {
                close();
                resolved.run();
              }}
            />
          );
        })}
      </MenuGroup>
      <MenuSeparator />
      {manageCommand && (
        <MenuItem
          label={manageCommand.label}
          onSelect={() => {
            close();
            manageCommand.run();
          }}
        />
      )}
    </>
  );
}
