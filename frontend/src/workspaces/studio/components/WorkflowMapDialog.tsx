import { ComfyPresetMap } from "@/features/operations/ComfyPresetMap";
import { Dialog } from "@/shared/ui/Dialog";
import { useStudio, useStudioView } from "@/workspaces/studio/hooks/studioContext";
import { mapRequest } from "@/workspaces/studio/lib/mapRequest";
import { promptsOf, type Story } from "@/workspaces/studio/lib/story";

interface WorkflowMapDialogProps {
  story: Story;
  onClose: () => void;
}

/** The story's workflow as a map, with what the current prompt puts into it. */
export function WorkflowMapDialog({ story, onClose }: WorkflowMapDialogProps) {
  const { files, workflows } = useStudio();
  const current = useStudioView((view) => view.current);
  const [{ workflow, groups }] = workflows.values();
  const prompts = promptsOf(story);
  const at = Math.max(
    0,
    prompts.findIndex(({ id }) => id === current),
  );
  const prompt = prompts.at(at);
  return (
    <Dialog
      title="Workflow map"
      subtitle={prompt ? `${workflow.preset}, as it runs prompt ${at + 1}` : workflow.preset}
      panelClassName="studio-map-dialog"
      onClose={onClose}
    >
      <ComfyPresetMap request={mapRequest(story, prompt, workflow, groups, files)} />
    </Dialog>
  );
}
