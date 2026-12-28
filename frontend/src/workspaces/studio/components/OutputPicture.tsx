import type { MouseEvent, ReactNode } from "react";
import { formatDuration } from "@/entities/operation/jobs";
import { iconFilm, iconHourglass, iconPlay, iconTriangleAlert, type AppIcon } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatDurationSeconds } from "@/shared/lib/format";
import { Button } from "@/shared/ui/Button";
import { Icon } from "@/shared/ui/Icon";
import { ProgressBar } from "@/shared/ui/ProgressBar";
import { Tooltip } from "@/shared/ui/Tooltip";
import { useStudio } from "@/workspaces/studio/hooks/studioContext";
import { placeInLine, stepOf, type PromptState } from "@/workspaces/studio/lib/standing";
import { TakePicture } from "./TakePicture";

export interface OutputPictureProps {
  promptId: string;
  number: number;
  state: PromptState;
  /** False until the takes are listed, and while the prompt's preset is not there. */
  canRender: boolean;
  /** How long a render of it usually takes, in seconds; null when nothing says so. */
  estimate: number | null;
  /** For a click on the take. */
  onOpen?: (event: MouseEvent) => void;
  /** Over the take, such as the clip while it is pointed at. */
  children?: ReactNode;
}

/** The take on show; or how far it is, or what renders one. */
export function OutputPicture({
  promptId,
  number,
  state,
  canRender,
  estimate,
  onOpen,
  children,
}: OutputPictureProps) {
  const { renders } = useStudio();
  const { standing, take, render } = state;
  const start = () => renders.start({ prompt: promptId });

  if (standing === "rendering") {
    const step = stepOf(render);
    return (
      <Frame tone="rendering">
        {take && <TakePicture take={take} />}
        <div className="studio-output__progress">
          <span>{step.text}</span>
          <ProgressBar value={step.percent} label={`Render of prompt ${number}`} />
        </div>
      </Frame>
    );
  }
  if (standing === "failed") {
    return (
      <Frame tone="failed" mark={iconTriangleAlert}>
        <Tooltip content={state.failure} whenTruncated>
          <p className="studio-output__failure">{state.failure}</p>
        </Tooltip>
        <Button size="xs" disabled={!canRender} onClick={start}>
          Try again
        </Button>
      </Frame>
    );
  }
  if (take) {
    const { duration } = take.item.file;
    return (
      <button
        type="button"
        className="studio-output__frame"
        aria-label={`Open take ${take.number} of prompt ${number}`}
        onClick={onOpen}
      >
        <TakePicture take={take} />
        {children}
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
  }
  if (standing === "waiting") {
    return (
      <Frame mark={iconHourglass}>
        <p>{placeInLine(state.place)}</p>
      </Frame>
    );
  }
  if (standing === "new" && canRender) {
    return (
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
  }
  return (
    <Frame mark={iconFilm}>
      <p>{standing === "unwritten" ? "Waits for its text" : "Not rendered yet"}</p>
    </Frame>
  );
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
