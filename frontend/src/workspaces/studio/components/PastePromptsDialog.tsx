import { useState } from "react";
import { Dialog, DialogActions } from "@/shared/ui/Dialog";
import { TextArea } from "@/shared/ui/Field";
import { useStudio } from "@/workspaces/studio/hooks/studioContext";
import { promptsFromText } from "@/workspaces/studio/lib/newStory";
import { countOf, workflowAt } from "@/workspaces/studio/lib/story";
import { addPrompts } from "@/workspaces/studio/lib/storyActions";
import { WorkflowSelect } from "./WorkflowSelect";

interface PastePromptsDialogProps {
  /** Takes along a first prompt that is still being written, which the list then follows. */
  onBeforeAdd: () => void;
  onClose: () => void;
}

/** Turns a list written elsewhere into prompts at the end of the story. */
export function PastePromptsDialog({ onBeforeAdd, onClose }: PastePromptsDialogProps) {
  const studio = useStudio();
  const { editor, references, workflows } = studio;
  const [text, setText] = useState("");
  const story = editor.read();
  const [workflowId, setWorkflowId] = useState(() => workflowAt(story, story.items.length));
  const groups = workflows.get(workflowId)?.groups ?? [];
  const prompts = promptsFromText(text, workflowId, groups, references);
  return (
    <Dialog
      title="Paste prompts"
      description="One prompt per paragraph. References named with @ are plugged in."
      panelClassName="studio-paste-dialog"
      onClose={onClose}
      confirmDisabled={prompts.length === 0}
      onConfirm={() => {
        onBeforeAdd();
        if (addPrompts(studio, prompts)) onClose();
      }}
      footer={
        <DialogActions
          confirmLabel={prompts.length > 0 ? `Add ${countOf(prompts.length, "prompt")}` : "Add"}
          cancelLabel="Close"
          onCancel={onClose}
        />
      }
    >
      <TextArea
        aria-label="Prompts"
        rows={11}
        value={text}
        placeholder={"A lighthouse at dawn, mist over the water.\n\nThe same lighthouse at night."}
        onChange={(event) => setText(event.target.value)}
      />
      {workflows.size > 1 && (
        <div className="studio-paste-dialog__workflow">
          <span aria-hidden="true">Workflow</span>
          <WorkflowSelect
            value={workflowId}
            onChange={({ workflow }) => setWorkflowId(workflow.id)}
          />
        </div>
      )}
    </Dialog>
  );
}
