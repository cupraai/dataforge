import { useMemo, useState } from "react";
import { isVideo } from "@/entities/asset/model/itemKind";
import { galleryItemMediaUrl } from "@/entities/asset/model/thumbnail";
import { MediaPagerDialog, type PagedMedia } from "@/entities/asset/ui/MediaPagerDialog";
import { formatElapsed } from "@/entities/operation/jobs";
import { iconCheck } from "@/shared/icons";
import { formatRelativeTime } from "@/shared/lib/format";
import type { StudioTake } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { useStudio } from "@/workspaces/studio/hooks/studioContext";
import { chooseTake, type PromptState } from "@/workspaces/studio/lib/standing";
import { promptLabel, type Prompt } from "@/workspaces/studio/lib/story";

interface TakeDialogProps {
  prompt: Prompt;
  number: number;
  state: PromptState;
  onClose: () => void;
}

/** A prompt's takes at full size, to look through and pick the one that stands for it. */
export function TakeDialog({ prompt, number, state, onClose }: TakeDialogProps) {
  const { editor } = useStudio();
  const { takes, take: shown } = state;
  const [seenId, setSeenId] = useState(shown?.id);
  const index = Math.max(
    0,
    takes.findIndex(({ id }) => id === seenId),
  );
  const media = useMemo(
    () =>
      takes.map(({ item, number: takeNumber }): PagedMedia => ({
        path: item.file.path,
        url: galleryItemMediaUrl(item.file),
        kind: isVideo(item) ? "video" : "image",
        alt: `Take ${takeNumber}`,
      })),
    [takes],
  );
  const take = takes[index];
  if (!take) return null;
  const inUse = take === shown;
  return (
    <MediaPagerDialog
      media={media}
      label={`Takes of prompt ${number}`}
      title={`${promptLabel(prompt)}, take ${take.number}`}
      itemWord="take"
      index={index}
      onIndexChange={(next) => setSeenId(takes[next]?.id)}
      onClose={onClose}
    >
      <div className="studio-take">
        <div className="studio-take__facts">
          <p>{takeFacts(take)}</p>
          <p className="studio-take__text" data-scroll-lock-allow>
            {take.text}
          </p>
        </div>
        <Button
          icon={inUse ? iconCheck : undefined}
          disabled={inUse}
          onClick={() => editor.amend(chooseTake(prompt.id, take, takes))}
        >
          {inUse ? "In use" : "Use this take"}
        </Button>
      </div>
    </MediaPagerDialog>
  );
}

function takeFacts({ seed, created_at, seconds, recipe }: StudioTake): string {
  return [
    recipe.preset,
    seed != null && `seed ${seed}`,
    formatRelativeTime(created_at),
    seconds != null && `took ${formatElapsed(seconds)}`,
  ]
    .filter(Boolean)
    .join(" · ");
}
