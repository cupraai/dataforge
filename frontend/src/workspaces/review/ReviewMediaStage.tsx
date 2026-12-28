import { MediaStage, type MediaStageClasses } from "@/features/viewer/MediaStage";
import type { GalleryItem } from "@/shared/types";

const REVIEW_MEDIA_CLASSES: MediaStageClasses = {
  audioRoot: "review-media review-media--audio",
  audioCard: "review-media__audio-card",
  waveform: "review-media__waveform",
  audioPlayer: "review-media__audio-player",
  videoRoot: "review-media",
  video: "review-media__video",
  imageZoom: "review-media__zoom",
  image: "review-media__img",
};

interface ReviewMediaStageProps {
  item: GalleryItem;
  zoomKeys?: boolean;
  onResolution: (width: number, height: number, path: string) => void;
}

/** Centered media stage on `--bg-media` shared by Caption issues and Quality review queues. */
export function ReviewMediaStage({ item, zoomKeys = true, onResolution }: ReviewMediaStageProps) {
  return (
    <MediaStage
      item={item}
      zoomKeys={zoomKeys}
      classes={REVIEW_MEDIA_CLASSES}
      video={{ usePlaybackCheck: true }}
      onResolution={onResolution}
    />
  );
}
