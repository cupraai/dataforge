import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
  type SyntheticEvent,
} from "react";
import {
  MEDIA_STALL_MS,
  problemFromError,
  type MediaProblemKind,
} from "@/shared/lib/mediaProblems";

/** ``HTMLMediaElement.HAVE_METADATA``: spelled out because jsdom stubs lack static constants. */
const HAVE_METADATA = 1;

/**
 * Why a `<video>` is not showing `src`, so an undecodable file never looks like it is loading.
 * Spread `mediaProps`, call `noteMetadata` on load, and put `retryKey` in its `key`.
 */
export function useMediaPlaybackProblem(
  src: string | undefined,
  videoRef?: RefObject<HTMLVideoElement | null>,
) {
  const [failure, setFailure] = useState<{ key: string; kind: MediaProblemKind } | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  // Keyed on `src#retryKey` rather than cleared in an effect, so a fast cached load or
  // StrictMode effect re-run cannot wipe a `loadedmetadata` that already landed.
  const loadedKeyRef = useRef<string | null>(null);
  const attemptKey = src ? `${src}#${retryKey}` : null;

  const fail = useCallback(
    (kind: MediaProblemKind) => {
      if (attemptKey) setFailure({ key: attemptKey, kind });
    },
    [attemptKey],
  );

  /** Call from `loadedmetadata` (and playback events); clears any earlier stall once frames load. */
  const noteMetadata = useCallback(
    (video: HTMLVideoElement) => {
      if (!attemptKey) return;
      loadedKeyRef.current = attemptKey;
      // Sound with no decodable picture: how Chrome can treat an MPEG-4 Part 2 track.
      if (video.videoWidth === 0) {
        fail("no-picture");
        return;
      }
      setFailure((current) => (current && current.key === attemptKey ? null : current));
    },
    [attemptKey, fail],
  );

  useEffect(() => {
    if (!attemptKey) return;
    if (loadedKeyRef.current === attemptKey) return;
    const currentVideo = videoRef?.current;
    if (currentVideo && currentVideo.readyState >= HAVE_METADATA && currentVideo.videoWidth > 0) {
      loadedKeyRef.current = attemptKey;
      return;
    }
    const timer = setTimeout(() => {
      if (loadedKeyRef.current === attemptKey) return;
      const video = videoRef?.current;
      if (video && (video.readyState >= HAVE_METADATA || video.videoWidth > 0)) {
        noteMetadata(video);
        return;
      }
      setFailure({ key: attemptKey, kind: "stalled" });
    }, MEDIA_STALL_MS);
    return () => clearTimeout(timer);
  }, [attemptKey, noteMetadata, videoRef]);

  const retry = useCallback(() => {
    setFailure(null);
    setRetryKey((key) => key + 1);
  }, []);

  const handleReady = useCallback(
    (event: SyntheticEvent<HTMLVideoElement>) => {
      noteMetadata(event.currentTarget);
    },
    [noteMetadata],
  );

  const mediaProps = {
    onError: (event: SyntheticEvent<HTMLVideoElement>) =>
      fail(problemFromError(event.currentTarget.error)),
    onLoadedData: handleReady,
    onCanPlay: handleReady,
    onPlaying: handleReady,
  };

  return {
    problem: failure && failure.key === attemptKey ? failure.kind : null,
    retry,
    retryKey,
    mediaProps,
    noteMetadata,
  };
}
