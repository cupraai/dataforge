import { classNames } from "@/shared/lib/classNames";
import type { StudioTake } from "@/shared/types";
import { Tooltip } from "@/shared/ui/Tooltip";
import { useStudio } from "@/workspaces/studio/hooks/studioContext";
import { chooseTake } from "@/workspaces/studio/lib/standing";
import { openInFocus } from "@/workspaces/studio/lib/storyActions";
import { TakePicture } from "./TakePicture";

/** As many as fit below the picture beside the count of the rest. */
const MOST_SHOWN = 4;

interface TakeStripProps {
  promptId: string;
  /** The prompt's place in the story. */
  number: number;
  /** By number, the newest last. */
  takes: readonly StudioTake[];
  shown: StudioTake | null;
}

/** The latest takes around the one on show; picking one lets it stand for the prompt. */
export function TakeStrip({ promptId, number, takes, shown }: TakeStripProps) {
  const studio = useStudio();
  const at = shown ? takes.indexOf(shown) : -1;
  const first = Math.max(0, Math.min(takes.length - MOST_SHOWN, at - MOST_SHOWN + 2));
  const rest = takes.length - MOST_SHOWN;
  // The empty strip keeps its room, so the first take does not move the rows below.
  return (
    <div className="studio-takes" role="group" aria-label={`Takes of prompt ${number}`}>
      {takes.slice(first, first + MOST_SHOWN).map((take) => (
        <Tooltip key={take.id} content={takeLabel(take)}>
          <button
            type="button"
            className={classNames("studio-takes__take", take === shown && "studio-takes__take--on")}
            aria-label={`Take ${take.number}`}
            aria-pressed={take === shown}
            onClick={() => studio.editor.amend(chooseTake(promptId, take, takes))}
          >
            <TakePicture take={take} />
          </button>
        </Tooltip>
      ))}
      {rest > 0 && (
        <button
          type="button"
          className="studio-takes__rest"
          aria-label={`All takes of prompt ${number}`}
          onClick={() => openInFocus(studio, promptId)}
        >
          +{rest}
        </button>
      )}
    </div>
  );
}

function takeLabel({ number, seed }: StudioTake): string {
  return seed == null ? `Take ${number}` : `Take ${number}, seed ${seed}`;
}
