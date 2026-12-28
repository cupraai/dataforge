import type { StudioTake } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { useLinkedClips } from "@/workspaces/studio/hooks/useLinkedClips";
import { TakeStage } from "./TakeStage";

interface TakePairProps {
  beside: StudioTake;
  shown: StudioTake;
  /** Puts the one beside on show, and the other in its place. */
  onUse: () => void;
}

/** Two takes next to each other; clips play together, with the sound of the one on show. */
export function TakePair({ beside, shown, onUse }: TakePairProps) {
  const { firstRef, secondRef } = useLinkedClips(`${beside.id} ${shown.id}`);
  return (
    <div className="studio-pair">
      <figure>
        <TakeStage take={beside} videoRef={firstRef} paired silent loop={false} />
        <figcaption>
          Take {beside.number}
          <Button size="xs" onClick={onUse}>
            Use this take
          </Button>
        </figcaption>
      </figure>
      <figure>
        <TakeStage take={shown} videoRef={secondRef} paired loop={false} />
        <figcaption>Take {shown.number}, on show</figcaption>
      </figure>
    </div>
  );
}
