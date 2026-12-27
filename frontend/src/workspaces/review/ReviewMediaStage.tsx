import { AudioWaveform } from "@/features/gallery/components/AudioWaveform";
import { ZoomableImage } from "@/features/gallery/components/ZoomableImage";
import { isAudio, isVideo } from "@/features/gallery/lib/itemKind";
import { galleryItemMediaUrl, galleryItemWaveformUrl } from "@/features/gallery/lib/thumbnail";
import type { GalleryItem } from "@/shared/types";
import { PlaybackCheckedVideo } from "@/shared/ui/PlaybackCheckedVideo";

interface ReviewMediaStageProps {
  item: GalleryItem;
  zoomKeys?: boolean;
  onResolution: (width: number, height: number, path: string) => void;
}

/** Centered media stage on `--bg-media` shared by Caption issues and Quality review queues. */
export function ReviewMediaStage({ item, zoomKeys = true, onResolution }: ReviewMediaStageProps) {
  if (isAudio(item)) {
    return (
      <div className="review-media review-media--audio">
        <div className="review-media__audio-card">
          <AudioWaveform src={galleryItemWaveformUrl(item)} className="review-media__waveform" />
          <audio
            key={item.path}
            className="review-media__audio-player"
            src={galleryItemMediaUrl(item)}
            controls
            preload="metadata"
          />
        </div>
      </div>
    );
  }

  if (isVideo(item)) {
    return (
      <div className="review-media">
        <PlaybackCheckedVideo
          key={item.path}
          className="review-media__video"
          src={galleryItemMediaUrl(item)}
          controls
          autoPlay
          loop
          muted
          playsInline
          onLoadedMetadata={(event) => {
            const video = event.currentTarget;
            onResolution(video.videoWidth, video.videoHeight, item.path);
          }}
        />
      </div>
    );
  }

  return (
    <ZoomableImage
      key={item.path}
      className="review-media__zoom"
      imgClassName="review-media__img"
      zoomKeys={zoomKeys}
      src={galleryItemMediaUrl(item)}
      alt={item.name}
      onLoad={(event) => {
        const img = event.currentTarget;
        onResolution(img.naturalWidth, img.naturalHeight, item.path);
      }}
    />
  );
}
