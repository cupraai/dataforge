import { useEffect, useRef } from "react";
import { formatDuration } from "@/entities/operation/jobs";
import { iconPlay } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import { Button } from "@/shared/ui/Button";
import { Tooltip } from "@/shared/ui/Tooltip";
import { useStudio, useStudioView } from "@/workspaces/studio/hooks/studioContext";
import { useDropTarget } from "@/workspaces/studio/hooks/useDragAndDrop";
import { usePlugs } from "@/workspaces/studio/hooks/usePlugs";
import type { OpenWorkflow } from "@/workspaces/studio/lib/openWorkflow";
import type { PromptState } from "@/workspaces/studio/lib/standing";
import { editPrompt, type Prompt, type Story } from "@/workspaces/studio/lib/story";
import { plugReference, sendToWorkflow } from "@/workspaces/studio/lib/storyActions";
import { ChangedMark } from "./ChangedMark";
import { OwnSettings } from "./OwnSettings";
import { PromptSlots } from "./PromptSlots";
import { PromptText } from "./PromptText";
import { PromptTitle } from "./PromptTitle";
import { SentText } from "./SentText";
import { WorkflowSelect } from "./WorkflowSelect";

interface PromptPanelProps {
  story: Story;
  prompt: Prompt;
  /** Its place in the story, counted from 1. */
  number: number;
  workflow: OpenWorkflow;
  state: PromptState;
  /** The takes are listed, so what is missing is really missing. */
  listed: boolean;
  /** How long a render of it usually takes, in seconds; null when nothing says so. */
  estimate: number | null;
}

/** Everything about the prompt in Focus: its text, references and settings, and what is sent. */
export function PromptPanel({
  story,
  prompt,
  number,
  workflow,
  state,
  listed,
  estimate,
}: PromptPanelProps) {
  const studio = useStudio();
  const { editor, renders, view } = studio;
  const { id } = prompt;
  const { groups } = workflow;
  const { rows, plugged } = usePlugs(prompt, groups);
  const textRef = useRef<Pick<HTMLElement, "focus">>(null);
  const typing = useStudioView(({ wanted }) => wanted?.id === id && wanted.type);
  useEffect(() => {
    if (!typing) return;
    view.setState({ wanted: null });
    textRef.current?.focus();
  }, [typing, view]);
  const drop = useDropTarget({
    placeFor: (dragged) => (dragged.kind === "reference" ? "into" : null),
    onDrop: (dragged) => plugReference(studio, prompt, workflow, dragged.id),
  });

  const { standing } = state;
  const isInLine = standing === "waiting" || standing === "rendering";
  const hasSettings = workflow.settings.some(({ name }) =>
    workflow.workflow.per_prompt.includes(name),
  );
  return (
    <>
      <div
        className={classNames("studio-settings studio-prompt", drop.place && "studio-prompt--into")}
        data-scroll-lock-allow
        {...drop.dropProps}
      >
        <section className="studio-settings__section">
          <PromptTitle prompt={prompt} number={number} />
          <PromptText
            ref={textRef}
            prompt={prompt}
            groups={groups}
            slotRows={rows}
            plugged={plugged}
            presetName={workflow.workflow.preset}
            label={`Prompt ${number}`}
            rows={7}
            placeholder="Describe the picture. Type @ to name a reference."
            onType={(change) => editor.edit(editPrompt(id, change), { typing: `text ${id}` })}
          />
        </section>
        {studio.workflows.size > 1 && (
          <section className="studio-settings__section">
            <div className="studio-settings__head">
              <h3>Workflow</h3>
            </div>
            <WorkflowSelect
              value={workflow.workflow.id}
              onChange={(open) => sendToWorkflow(studio, [prompt], open)}
            />
          </section>
        )}
        {groups.length > 0 && (
          <section className="studio-settings__section">
            <div className="studio-settings__head">
              <h3>References</h3>
            </div>
            <PromptSlots prompt={prompt} groups={groups} rows={rows} />
          </section>
        )}
        {hasSettings && (
          <section className="studio-settings__section">
            <div className="studio-settings__head">
              <h3>Settings</h3>
            </div>
            <div className="studio-prompt__settings">
              <OwnSettings prompt={prompt} open={workflow} />
            </div>
          </section>
        )}
        <SentText story={story} prompt={prompt} take={state.take} />
      </div>
      <footer className="studio-prompt__foot">
        {standing === "changed" ? (
          <ChangedMark changed={state.changed} />
        ) : (
          <span>{listed && whereItStands(state, estimate)}</span>
        )}
        <Tooltip content="Render this prompt" shortcut={SHORTCUTS.studioRender}>
          <Button
            variant="primary"
            icon={iconPlay}
            disabled={!listed || !workflow.preset || isInLine || standing === "unwritten"}
            onClick={() => renders.start({ prompt: id })}
          >
            Render
          </Button>
        </Tooltip>
      </footer>
    </>
  );
}

function whereItStands({ standing, take }: PromptState, estimate: number | null): string {
  if (standing === "unwritten") return "Needs a text first";
  if (standing === "rendering") return "Rendering now";
  if (standing === "waiting") return "Waiting in line";
  if (standing === "failed") return "The last render failed";
  if (take) return `Take ${take.number} is up to date`;
  return estimate === null ? "Not rendered yet" : `About ${formatDuration(estimate)}`;
}
