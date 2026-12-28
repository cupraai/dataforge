import { ComfyPresetMap } from "@/features/operations/ComfyPresetMap";
import { Dialog } from "@/shared/ui/Dialog";
import { useStudio, useStudioView } from "@/workspaces/studio/hooks/studioContext";
import { mapRequest } from "@/workspaces/studio/lib/mapRequest";
import type { OpenWorkflow } from "@/workspaces/studio/lib/openWorkflow";
import { promptsOf, type Story } from "@/workspaces/studio/lib/story";

interface WorkflowMapDialogProps {
  story: Story;
  open: OpenWorkflow;
  onClose: () => void;
}

/** A workflow as a map, with what the current prompt puts into it, or its first one. */
export function WorkflowMapDialog({ story, open, onClose }: WorkflowMapDialogProps) {
  const { files } = useStudio();
  const current = useStudioView((view) => view.current);
  const { workflow, groups } = open;
  const prompts = promptsOf(story);
  const own = prompts.filter(({ workflow_id }) => workflow_id === workflow.id);
  const prompt = own.find(({ id }) => id === current) ?? own.at(0);
  return (
    <Dialog
      title="Workflow map"
      subtitle={
        prompt
          ? `${workflow.preset}, as it runs prompt ${prompts.indexOf(prompt) + 1}`
          : workflow.preset
      }
      panelClassName="studio-map-dialog"
      onClose={onClose}
    >
      <ComfyPresetMap request={mapRequest(story, prompt, workflow, groups, files)} />
    </Dialog>
  );
}
