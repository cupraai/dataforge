import { useEffect, useState } from "react";
import { formatDuration } from "@/entities/operation/jobs";
import { iconHourglass, iconPencil, iconPlay, iconPlus, iconTriangleAlert } from "@/shared/icons";
import type { StudioTake } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { EmptyState } from "@/shared/ui/EmptyState";
import { Icon } from "@/shared/ui/Icon";
import { ProgressBar } from "@/shared/ui/ProgressBar";
import { Tooltip } from "@/shared/ui/Tooltip";
import { useStudio } from "@/workspaces/studio/hooks/studioContext";
import type { OpenWorkflow } from "@/workspaces/studio/lib/openWorkflow";
import {
  chooseTake,
  placeInLine,
  stepOf,
  type PromptState,
} from "@/workspaces/studio/lib/standing";
import type { Prompt } from "@/workspaces/studio/lib/story";
import { addPrompt } from "@/workspaces/studio/lib/storyActions";
import { TakeBar } from "./TakeBar";
import { TakePair } from "./TakePair";
import { TakeStage } from "./TakeStage";

interface FocusViewProps {
  prompt: Prompt;
  /** Its place in the story, counted from 1. */
  number: number;
  workflow: OpenWorkflow;
  state: PromptState;
  /** The takes are listed, so what is missing is really missing. */
  listed: boolean;
  /** How long a render of it usually takes, in seconds; null when nothing says so. */
  estimate: number | null;
  /** Goes to where its text is written. */
  onWrite: () => void;
  onDeleteTake: (take: StudioTake) => void;
}

/** One prompt, large: the take on show or two side by side, and all of them in a row below. */
export function FocusView(props: FocusViewProps) {
  const { prompt, number, workflow, state, listed, onDeleteTake } = props;
  const { editor, view } = useStudio();
  const { take, takes } = state;
  // The prompt before it may be gone, as after an undo.
  useEffect(() => view.setState({ current: prompt.id }), [prompt.id, view]);
  const [besideId, setBesideId] = useState<string | null>(null);
  const beside = takes.find(({ id }) => id === besideId && id !== take?.id) ?? null;
  const canRender = listed && workflow.preset !== null;
  return (
    <div className="studio-focus">
      <div className="studio-focus__stage">
        {take ? (
          <>
            {beside ? (
              <TakePair
                beside={beside}
                shown={take}
                onUse={() => {
                  setBesideId(take.id);
                  editor.amend(chooseTake(prompt.id, beside, takes));
                }}
              />
            ) : (
              <div className="studio-focus__one">
                <TakeStage take={take} />
              </div>
            )}
            <RenderNote promptId={prompt.id} number={number} state={state} canRender={canRender} />
          </>
        ) : (
          listed && <NoTake {...props} canRender={canRender} />
        )}
      </div>
      <TakeBar
        prompt={prompt}
        number={number}
        workflow={workflow}
        state={state}
        beside={beside}
        onBeside={(next) => setBesideId(next?.id ?? null)}
        onDelete={onDeleteTake}
      />
    </div>
  );
}

interface RenderNoteProps {
  promptId: string;
  number: number;
  state: PromptState;
  canRender: boolean;
}

/** How the next take is coming along, over the one that can be looked at meanwhile. */
function RenderNote({ promptId, number, state, canRender }: RenderNoteProps) {
  const { renders } = useStudio();
  const { standing, failure, place, render } = state;
  if (standing === "rendering") {
    const step = stepOf(render);
    return (
      <div className="studio-note">
        <span>{step.text}</span>
        <ProgressBar value={step.percent} label={`Render of prompt ${number}`} />
      </div>
    );
  }
  if (standing === "waiting") {
    return (
      <div className="studio-note">
        <Icon icon={iconHourglass} />
        <span>{placeInLine(place)}</span>
      </div>
    );
  }
  if (standing !== "failed") return null;
  return (
    <div className="studio-note studio-note--failed" role="status">
      <Icon icon={iconTriangleAlert} />
      <Tooltip content={failure} whenTruncated>
        <span>{failure}</span>
      </Tooltip>
      <Button size="xs" disabled={!canRender} onClick={() => renders.start({ prompt: promptId })}>
        Try again
      </Button>
    </div>
  );
}

/** What stands in place of the first take. */
function NoTake({
  prompt,
  number,
  state,
  canRender,
  estimate,
  onWrite,
}: FocusViewProps & { canRender: boolean }) {
  const { renders } = useStudio();
  const { standing, failure, place, render } = state;
  const start = () => renders.start({ prompt: prompt.id });
  if (standing === "unwritten") {
    return (
      <EmptyState
        buddy="resting"
        title="Not written yet"
        description="It can be rendered once it has a text."
        action={
          <Button icon={iconPencil} onClick={onWrite}>
            Write its text
          </Button>
        }
      />
    );
  }
  if (standing === "failed") {
    return (
      <EmptyState
        icon={iconTriangleAlert}
        variant="error"
        title="The render failed"
        description={failure}
        action={
          <Button variant="primary" icon={iconPlay} disabled={!canRender} onClick={start}>
            Try again
          </Button>
        }
      />
    );
  }
  if (standing === "waiting") {
    return <EmptyState buddy="resting" title="Waiting" description={`${placeInLine(place)}.`} />;
  }
  if (standing === "rendering") {
    const step = stepOf(render);
    return (
      <EmptyState buddy="studio" title="Rendering the first take" description={step.text}>
        <ProgressBar value={step.percent} label={`Render of prompt ${number}`} />
      </EmptyState>
    );
  }
  return (
    <EmptyState
      buddy="not-rendered"
      title="Not rendered yet"
      description={
        estimate === null
          ? "Its first take shows up here."
          : `A take needs about ${formatDuration(estimate)}.`
      }
      action={
        <Button variant="primary" icon={iconPlay} disabled={!canRender} onClick={start}>
          Render
        </Button>
      }
    />
  );
}

/** Focus in a story that has only parts so far. */
export function NoPrompts() {
  const studio = useStudio();
  return (
    <div className="studio-focus__none">
      <EmptyState
        buddy="resting"
        title="No prompts yet"
        description="Write the first one, then work on it here."
        action={
          <Button icon={iconPlus} onClick={() => addPrompt(studio)}>
            Add prompt
          </Button>
        }
      />
    </div>
  );
}
