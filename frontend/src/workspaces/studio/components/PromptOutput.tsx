import type { ReactNode } from "react";
import { formatDuration } from "@/entities/operation/jobs";
import { iconFilm, iconHourglass, iconPlay, iconTriangleAlert, type AppIcon } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatDurationSeconds } from "@/shared/lib/format";
import { Button } from "@/shared/ui/Button";
import { Icon } from "@/shared/ui/Icon";
import { ProgressBar } from "@/shared/ui/ProgressBar";
import { Tooltip } from "@/shared/ui/Tooltip";
import { useStudio } from "@/workspaces/studio/hooks/studioContext";
import type { PromptState } from "@/workspaces/studio/lib/standing";
import type { Prompt } from "@/workspaces/studio/lib/story";
import { TakePicture } from "./TakePicture";
import { TakeStrip } from "./TakeStrip";

interface PromptOutputProps {
  prompt: Prompt;
  number: number;
  state: PromptState;
  /** False until the takes are listed, and while the prompt's preset is not there. */
  canRender: boolean;
  /** How long a render of it usually takes, in seconds; null when nothing says so. */
  estimate: number | null;
}

/** What a prompt has been rendered to, with its other takes below; or how far that is. */
export function PromptOutput({ prompt, number, state, canRender, estimate }: PromptOutputProps) {
  const { renders, view } = useStudio();
  const { id } = prompt;
  const { standing, take, render } = state;
  const start = () => renders.start({ prompt: id });

  let picture: ReactNode;
  if (standing === "rendering") {
    const { step, steps } = render ?? { step: null, steps: null };
    picture = (
      <Frame tone="rendering">
        {take && <TakePicture take={take} />}
        <div className="studio-output__progress">
          <span>{step && steps ? `Step ${step} of ${steps}` : "Starting..."}</span>
          <ProgressBar
            value={step && steps ? (step / steps) * 100 : 0}
            label={`Render of prompt ${number}`}
          />
        </div>
      </Frame>
    );
  } else if (standing === "failed") {
    picture = (
      <Frame tone="failed" mark={iconTriangleAlert}>
        <Tooltip content={state.failure} whenTruncated>
          <p className="studio-output__failure">{state.failure}</p>
        </Tooltip>
        <Button size="xs" disabled={!canRender} onClick={start}>
          Try again
        </Button>
      </Frame>
    );
  } else if (take) {
    const { duration } = take.item.file;
    picture = (
      <button
        type="button"
        className="studio-output__frame"
        aria-label={`Open take ${take.number} of prompt ${number}`}
        onClick={() => view.setState({ opened: id })}
      >
        <TakePicture take={take} />
        {duration != null && (
          <span className="studio-output__tag">
            <Icon icon={iconPlay} />
            {formatDurationSeconds(duration)}
          </span>
        )}
        {standing === "waiting" && (
          <span className="studio-output__tag studio-output__tag--waiting">
            <Icon icon={iconHourglass} />
            {placeInLine(state.place)}
          </span>
        )}
      </button>
    );
  } else if (standing === "waiting") {
    picture = (
      <Frame mark={iconHourglass}>
        <p>{placeInLine(state.place)}</p>
      </Frame>
    );
  } else if (standing === "new" && canRender) {
    picture = (
      <button
        type="button"
        className="studio-output__frame studio-output__frame--go"
        aria-label={`Render prompt ${number}`}
        onClick={start}
      >
        <span className="studio-output__mark">
          <Icon icon={iconFilm} />
          <Icon icon={iconPlay} />
        </span>
        <span className="studio-output__words">
          <span>Not rendered yet</span>
          <span>{estimate === null ? "Render" : `Render, about ${formatDuration(estimate)}`}</span>
        </span>
      </button>
    );
  } else {
    picture = (
      <Frame mark={iconFilm}>
        <p>{standing === "unwritten" ? "Waits for its text" : "Not rendered yet"}</p>
      </Frame>
    );
  }
  return (
    <div className="studio-output">
      {picture}
      <TakeStrip promptId={id} number={number} takes={state.takes} shown={take} />
    </div>
  );
}

function placeInLine(place: number): string {
  return place === 1 ? "Next in line" : `Number ${place} in line`;
}

function Frame({ tone, mark, children }: { tone?: string; mark?: AppIcon; children: ReactNode }) {
  return (
    <div className={classNames("studio-output__frame", tone && `studio-output__frame--${tone}`)}>
      {mark && (
        <span className="studio-output__mark">
          <Icon icon={mark} />
        </span>
      )}
      {children}
    </div>
  );
}
