import { useEffect, useRef } from "react";
import { formatElapsed } from "@/entities/operation/jobs";
import { STUDIO_SEED_INPUT } from "@/shared/constants";
import { iconColumns2, iconLayers, iconLock, iconRotateCcw, iconTrash2 } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatRelativeTime } from "@/shared/lib/format";
import type { StudioTake } from "@/shared/types";
import { IconButton } from "@/shared/ui/IconButton";
import { useStudio } from "@/workspaces/studio/hooks/studioContext";
import type { OpenWorkflow } from "@/workspaces/studio/lib/openWorkflow";
import { chooseTake, type PromptState } from "@/workspaces/studio/lib/standing";
import type { Prompt } from "@/workspaces/studio/lib/story";
import {
  goBackTo,
  keepsSeed,
  makeReference,
  takeFile,
  toggleSeed,
} from "@/workspaces/studio/lib/takes";
import { TakePicture } from "./TakePicture";

interface TakeBarProps {
  prompt: Prompt;
  number: number;
  workflow: OpenWorkflow;
  state: PromptState;
  /** The take beside the one on show, while two are compared. */
  beside: StudioTake | null;
  onBeside: (take: StudioTake | null) => void;
  onDelete: (take: StudioTake) => void;
}

/** Every take of a prompt in a row, and what can be done with the one on show. */
export function TakeBar({
  prompt,
  number,
  workflow,
  state,
  beside,
  onBeside,
  onDelete,
}: TakeBarProps) {
  const { editor } = useStudio();
  const { takes, take: shown } = state;
  const shownRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    shownRef.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [shown?.id]);
  return (
    <div className="studio-bar">
      <div
        className="studio-bar__takes"
        role="group"
        aria-label={`Takes of prompt ${number}`}
        data-scroll-lock-allow
      >
        {takes.map((take) => (
          <button
            key={take.id}
            ref={take === shown ? shownRef : undefined}
            type="button"
            className={classNames(
              "studio-bar__take",
              take === shown && "studio-bar__take--on",
              take === beside && "studio-bar__take--beside",
            )}
            aria-pressed={take === shown}
            onClick={() => {
              // While two are compared, the one on show stays and the other changes.
              if (!beside) editor.amend(chooseTake(prompt.id, take, takes));
              else if (take !== shown) onBeside(take);
            }}
          >
            <span className="studio-bar__picture">
              <TakePicture take={take} />
            </span>
            <span className="studio-bar__words">
              <b>Take {take.number}</b>
              <small>{formatRelativeTime(take.created_at)}</small>
            </span>
          </button>
        ))}
        {takes.length === 0 && (
          <p className="studio-bar__none">
            Takes line up here. Each render adds one, and none is overwritten.
          </p>
        )}
      </div>
      {shown && (
        <TakeActions
          prompt={prompt}
          workflow={workflow}
          state={state}
          take={shown}
          comparing={beside !== null}
          onCompare={() =>
            onBeside(beside ? null : (takes.filter((take) => take !== shown).at(-1) ?? null))
          }
          onDelete={() => onDelete(shown)}
        />
      )}
    </div>
  );
}

interface TakeActionsProps {
  prompt: Prompt;
  workflow: OpenWorkflow;
  state: PromptState;
  take: StudioTake;
  comparing: boolean;
  onCompare: () => void;
  onDelete: () => void;
}

function TakeActions({
  prompt,
  workflow,
  state,
  take,
  comparing,
  onCompare,
  onDelete,
}: TakeActionsProps) {
  const studio = useStudio();
  const kept = keepsSeed(prompt, workflow, take);
  const file = takeFile(take);
  const reference = studio.references.find((entry) => entry.file === file);
  const seeded = workflow.settings.some(({ name }) => name === STUDIO_SEED_INPUT);
  return (
    <div className="studio-bar__end">
      <p>{factsOf(take)}</p>
      <div className="studio-bar__actions" role="group" aria-label={`Take ${take.number}`}>
        <IconButton
          icon={iconColumns2}
          label="Compare two takes"
          variant="ghost"
          pressed={comparing}
          disabled={state.takes.length < 2}
          onClick={onCompare}
        />
        <IconButton
          icon={iconLock}
          label="Keep this seed"
          tooltip={kept ? "This seed is kept" : undefined}
          variant="ghost"
          pressed={kept}
          disabled={take.seed == null || !seeded}
          onClick={() => toggleSeed(studio, prompt, workflow, take)}
        />
        <IconButton
          icon={iconLayers}
          label="Use as a reference"
          tooltip={reference && `In the references as ${reference.name}`}
          variant="ghost"
          disabled={reference !== undefined}
          onClick={() => makeReference(studio, prompt, take)}
        />
        <IconButton
          icon={iconRotateCcw}
          label="Go back to this take's prompt"
          tooltip={take.prompt ? undefined : "This take was made before takes kept their prompt"}
          variant="ghost"
          disabled={!take.prompt || state.changed.length === 0}
          onClick={() => goBackTo(studio, prompt, take)}
        />
        <IconButton
          icon={iconTrash2}
          label="Delete this take..."
          variant="ghost"
          tone="danger"
          onClick={onDelete}
        />
      </div>
    </div>
  );
}

function factsOf({ seed, seconds }: StudioTake): string {
  const took = seconds == null ? "" : `rendered in ${formatElapsed(seconds)}`;
  if (seed == null) return took && took[0].toUpperCase() + took.slice(1);
  return took ? `Seed ${seed}, ${took}` : `Seed ${seed}`;
}
