import { useMemo } from "react";
import { optionalMediaUrl } from "@/entities/asset/api/media";
import { isVideoName } from "@/entities/asset/model/itemKind";
import { MediaPagerDialog, type PagedMedia } from "@/entities/asset/ui/MediaPagerDialog";
import type { TrainingSample } from "@/shared/types";

interface TrainingSampleDialogProps {
  samples: TrainingSample[];
  /** Says where in the run the samples come from, e.g. "Sample at epoch 3". */
  title: string;
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
}

/** One training sample at full size, with navigation across its round's samples. */
export function TrainingSampleDialog({
  samples,
  title,
  index,
  onIndexChange,
  onClose,
}: TrainingSampleDialogProps) {
  const media = useMemo(
    () =>
      samples.map(({ path, name, prompt }): PagedMedia => ({
        path,
        url: optionalMediaUrl(path, name),
        kind: isVideoName(name) ? "video" : "image",
        alt: prompt,
      })),
    [samples],
  );
  return (
    <MediaPagerDialog
      media={media}
      label={`Training sample ${index + 1} of ${samples.length}`}
      title={title}
      itemWord="sample"
      index={index}
      onIndexChange={onIndexChange}
      onClose={onClose}
    >
      <p className="media-pager-dialog__prompt" data-scroll-lock-allow>
        {samples[index]?.prompt}
      </p>
    </MediaPagerDialog>
  );
}
