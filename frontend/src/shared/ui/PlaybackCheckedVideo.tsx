import { useCallback, useRef, type Ref, type VideoHTMLAttributes } from "react";
import { useMediaPlaybackProblem } from "@/shared/hooks/useMediaPlaybackProblem";
import { MediaProblemNotice } from "@/shared/ui/MediaProblemNotice";

type PlaybackCheckedVideoProps = Omit<VideoHTMLAttributes<HTMLVideoElement>, "src"> & {
  src: string;
  videoRef?: Ref<HTMLVideoElement>;
};

function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (typeof ref === "function") ref(value);
  else if (ref) ref.current = value;
}

/** A `<video>` that says why it cannot play, with Retry; its parent must be positioned. */
export function PlaybackCheckedVideo({
  src,
  videoRef,
  onError,
  onLoadedMetadata,
  onLoadedData,
  onCanPlay,
  onPlaying,
  ...props
}: PlaybackCheckedVideoProps) {
  const internalRef = useRef<HTMLVideoElement | null>(null);
  const playback = useMediaPlaybackProblem(src, internalRef);
  const setRef = useCallback(
    (node: HTMLVideoElement | null) => {
      internalRef.current = node;
      assignRef(videoRef, node);
    },
    [videoRef],
  );

  return (
    <>
      <video
        key={playback.retryKey}
        ref={setRef}
        src={src}
        {...props}
        onError={(event) => {
          playback.mediaProps.onError(event);
          onError?.(event);
        }}
        onLoadedMetadata={(event) => {
          playback.noteMetadata(event.currentTarget);
          onLoadedMetadata?.(event);
        }}
        onLoadedData={(event) => {
          playback.mediaProps.onLoadedData(event);
          onLoadedData?.(event);
        }}
        onCanPlay={(event) => {
          playback.mediaProps.onCanPlay(event);
          onCanPlay?.(event);
        }}
        onPlaying={(event) => {
          playback.mediaProps.onPlaying(event);
          onPlaying?.(event);
        }}
      />
      {playback.problem && (
        <MediaProblemNotice problem={playback.problem} onRetry={playback.retry} />
      )}
    </>
  );
}
