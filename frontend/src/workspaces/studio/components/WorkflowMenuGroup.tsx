import { MenuGroup, MenuItem } from "@/shared/ui/Menu";
import { useStudio } from "@/workspaces/studio/hooks/studioContext";
import type { Prompt } from "@/workspaces/studio/lib/story";
import { sendToWorkflow } from "@/workspaces/studio/lib/storyActions";

interface WorkflowMenuGroupProps {
  prompts: readonly Prompt[];
  onClose: () => void;
}

/** Chooses what renders the prompts, once the project has several workflows. */
export function WorkflowMenuGroup({ prompts, onClose }: WorkflowMenuGroupProps) {
  const studio = useStudio();
  const { workflows } = studio;
  if (workflows.size < 2 || prompts.length === 0) return null;
  return (
    <MenuGroup label="Workflow">
      {[...workflows.values()].map((open) => {
        const { id, preset } = open.workflow;
        return (
          <MenuItem
            key={id}
            kind="radio"
            checked={prompts.every(({ workflow_id }) => workflow_id === id)}
            label={preset}
            onSelect={() => {
              onClose();
              sendToWorkflow(studio, prompts, open);
            }}
          />
        );
      })}
    </MenuGroup>
  );
}
