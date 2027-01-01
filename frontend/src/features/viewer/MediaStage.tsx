import type { CSSProperties, ReactEventHandler, ReactNode, Ref, VideoHTMLAttributes } from "react";
import { isAudio, isVideo } from "@/entities/asset/model/itemKind";
import { galleryItemMediaUrl, galleryItemWaveformUrl } from "@/entities/asset/model/thumbnail";
import { AudioWaveform } from "@/entities/asset/ui/AudioWaveform";
import { classNames } from "@/shared/lib/classNames";
import type { GalleryItem } from "@/shared/types";
import { PlaybackCheckedVideo } from "@/shared/ui/PlaybackCheckedVideo";
import { ZoomableImage } from "@/shared/zoom/ZoomableImage";

export interface MediaStageVideoProps {
  /** Override the media URL (e.g. original unedited source during video editing). */
  src?: string;
  key?: string;
  ref?: Ref<HTMLVideoElement>;
  style?: CSSProperties;
  ariaHidden?: boolean;
  controls?: boolean;
  loop?: boolean;
  /** Extra props spread onto the `<video>` element (e.g. playback-problem handlers). */
  mediaProps?: Pick<
    VideoHTMLAttributes<HTMLVideoElement>,
    "onError" | "onLoadedData" | "onCanPlay" | "onPlaying"
  >;
  usePlaybackCheck?: boolean;
  onLoadedMetadata?: ReactEventHandler<HTMLVideoElement>;
  onVolumeChange?: ReactEventHandler<HTMLVideoElement>;
  onDurationChange?: ReactEventHandler<HTMLVideoElement>;
  /** Extra sibling elements inside the video wrapper (e.g. standby video, playback notice). */
  extras?: ReactNode;
  /** Optional style on the video wrapper element (e.g. `--video-aspect`). */
  wrapperStyle?: CSSProperties;
}

export interface MediaStageClasses {
  audioRoot?: string;
  audioCard?: string;
  waveform?: string;
  audioPlayer?: string;
  videoRoot?: string;
  video?: string;
  imageZoom?: string;
  image?: string;
}

interface MediaStageProps {
  item: GalleryItem;
  /** Override image source (e.g. captured animation frame preview). */
  imageSrc?: string;
  /** Override React key on the image zoom surface. */
  imageKey?: string;
  zoomKeys?: boolean;
  classes: MediaStageClasses;
  video?: MediaStageVideoProps;
  onResolution?: (width: number, height: number, path: string) => void;
  /** Overlay rendered inside `ZoomableImage` (e.g. Ideogram bounding boxes). */
  children?: ReactNode;
}

/**
 * Shared, editor-free media stage for audio, video, and images (GIF/WebP/still).
 * Used by both `GalleryItemStage` and `ReviewMediaStage`.
 */
export function MediaStage({
  item,
  imageSrc,
  imageKey,
  zoomKeys = true,
  classes,
  video,
  onResolution,
  children,
}: MediaStageProps) {
  if (isAudio(item)) {
    const player = (
      <>
        <AudioWaveform src={galleryItemWaveformUrl(item.file)} className={classes.waveform ?? ""} />
        <audio
          key={item.file.path}
          className={classes.audioPlayer}
          src={galleryItemMediaUrl(item.file)}
          controls
          preload="metadata"
        />
      </>
    );

    return (
      <div className={classNames(classes.audioRoot)}>
        {classes.audioCard ? <div className={classes.audioCard}>{player}</div> : player}
      </div>
    );
  }

  if (isVideo(item)) {
    const VideoTag = video?.usePlaybackCheck ? PlaybackCheckedVideo : "video";
    return (
      <div className={classes.videoRoot} style={video?.wrapperStyle}>
        <VideoTag
          key={video?.key ?? item.file.path}
          ref={video?.ref}
          className={classes.video}
          style={video?.style}
          aria-hidden={video?.ariaHidden}
          src={video?.src ?? galleryItemMediaUrl(item.file)}
          {...video?.mediaProps}
          controls={video?.controls ?? true}
          autoPlay
          loop={video?.loop ?? true}
          muted
          playsInline
          onLoadedMetadata={(event) => {
            const el = event.currentTarget;
            onResolution?.(el.videoWidth, el.videoHeight, item.file.path);
            video?.onLoadedMetadata?.(event);
          }}
          onVolumeChange={video?.onVolumeChange}
          onDurationChange={video?.onDurationChange}
        />
        {video?.extras}
      </div>
    );
  }

  return (
    <ZoomableImage
      key={imageKey ?? item.file.path}
      className={classes.imageZoom}
      imgClassName={classes.image}
      zoomKeys={zoomKeys}
      src={imageSrc ?? galleryItemMediaUrl(item.file)}
      alt={item.file.name}
      onLoad={(event) => {
        const img = event.currentTarget;
        onResolution?.(img.naturalWidth, img.naturalHeight, item.file.path);
      }}
    >
      {children}
    </ZoomableImage>
  );
}
