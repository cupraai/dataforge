import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import { mediaWaveformUrl } from "@/entities/asset/api/media";
import { isVideo } from "@/entities/asset/model/itemKind";
import { mediaCacheKey } from "@/entities/asset/model/thumbnail";
import type { MediaAudioInfoState } from "@/entities/asset/model/useMediaAudioInfo";
import { AudioWaveform } from "@/entities/asset/ui/AudioWaveform";
import { useChanged } from "@/shared/hooks/useChanged";
import { classNames } from "@/shared/lib/classNames";
import { formatTimePosition } from "@/shared/lib/format";
import type { GalleryItem } from "@/shared/types";

const INSPECTOR_WAVEFORM_WIDTH = 800;
const FOCUS_WAVEFORM_WIDTH = 1200;
const WAVEFORM_HEIGHT = 96;
const STEP_SECONDS = 1;
const COARSE_STEP_SECONDS = 5;

function percentPosition(seconds: number, duration: number): string {
  const clamped = Math.min(duration, Math.max(0, seconds));
  return `${(clamped / duration) * 100}%`;
}

export interface VideoAudioStripProps {
  item: GalleryItem;
  videoRef: RefObject<HTMLVideoElement | null>;
  audioInfo: MediaAudioInfoState;
  variant: "inspector" | "focus";
  /** Remount key of the backing `<video>`, so listeners rebind after retries or view switches. */
  videoKey?: string;
  /** Fallback duration from `<video>` metadata when headers and probe lacked one. */
  videoDuration?: number;
}

/** Playhead-synced audio waveform scrubber for a video in the inspector or Focus view. */
export function VideoAudioStrip({
  item,
  videoRef,
  audioInfo,
  variant,
  videoKey,
  videoDuration,
}: VideoAudioStripProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const [time, setTime] = useState(0);

  if (useChanged(item.file.path)) {
    setTime(0);
  }

  const hasAudio =
    isVideo(item) &&
    (audioInfo.status === "ready" ? audioInfo.info.has_audio : item.file.has_audio === true);
  const rawDuration =
    (audioInfo.status === "ready" ? audioInfo.info.duration : null) ??
    item.file.duration ??
    videoDuration;
  const duration =
    typeof rawDuration === "number" && Number.isFinite(rawDuration) && rawDuration > 0
      ? rawDuration
      : 0;
  const visible = hasAudio && duration > 0;

  useEffect(() => {
    const video = videoRef.current;
    if (!visible || !video) return;
    let frame = 0;

    const paint = (seconds: number) => {
      const marker = playheadRef.current;
      if (marker) marker.style.left = percentPosition(seconds, duration);
    };

    const tick = () => {
      paint(video.currentTime);
      frame = video.paused ? 0 : requestAnimationFrame(tick);
    };

    const start = () => {
      if (!frame) frame = requestAnimationFrame(tick);
    };

    const stop = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      paint(video.currentTime);
      setTime(video.currentTime);
    };

    const handleTimeUpdate = () => {
      if (video.paused) {
        paint(video.currentTime);
        setTime(video.currentTime);
      }
    };

    paint(video.currentTime);
    setTime(video.currentTime);
    if (!video.paused) start();

    video.addEventListener("play", start);
    video.addEventListener("playing", start);
    video.addEventListener("pause", stop);
    video.addEventListener("ended", stop);
    video.addEventListener("seeked", stop);
    video.addEventListener("loadedmetadata", handleTimeUpdate);
    video.addEventListener("timeupdate", handleTimeUpdate);

    return () => {
      if (frame) cancelAnimationFrame(frame);
      video.removeEventListener("play", start);
      video.removeEventListener("playing", start);
      video.removeEventListener("pause", stop);
      video.removeEventListener("ended", stop);
      video.removeEventListener("seeked", stop);
      video.removeEventListener("loadedmetadata", handleTimeUpdate);
      video.removeEventListener("timeupdate", handleTimeUpdate);
    };
  }, [duration, item.file.path, variant, videoKey, videoRef, visible]);

  const seekTo = useCallback(
    (seconds: number) => {
      if (duration <= 0) return;
      const clamped = Math.min(duration, Math.max(0, seconds));
      const video = videoRef.current;
      if (video) video.currentTime = clamped;
      if (playheadRef.current) {
        playheadRef.current.style.left = percentPosition(clamped, duration);
      }
      setTime(clamped);
    },
    [duration, videoRef],
  );

  const secondsAt = useCallback(
    (clientX: number): number => {
      const track = trackRef.current;
      if (!track || duration <= 0) return 0;
      const bounds = track.getBoundingClientRect();
      if (bounds.width <= 0) return 0;
      const fraction = (clientX - bounds.left) / bounds.width;
      return Math.min(duration, Math.max(0, fraction * duration));
    },
    [duration],
  );

  const handlePointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      event.currentTarget.focus();
      event.currentTarget.setPointerCapture(event.pointerId);
      seekTo(secondsAt(event.clientX));
    },
    [secondsAt, seekTo],
  );

  const handlePointerMove = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
      seekTo(secondsAt(event.clientX));
    },
    [secondsAt, seekTo],
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      const step = event.shiftKey ? COARSE_STEP_SECONDS : STEP_SECONDS;
      const current = videoRef.current?.currentTime ?? time;
      if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
        seekTo(current - step);
      } else if (event.key === "ArrowRight" || event.key === "ArrowUp") {
        seekTo(current + step);
      } else if (event.key === "Home") {
        seekTo(0);
      } else if (event.key === "End") {
        seekTo(duration);
      } else {
        return;
      }
      event.preventDefault();
    },
    [duration, seekTo, time, videoRef],
  );

  if (!visible) return null;

  const waveformSrc = mediaWaveformUrl(
    item.file.path,
    duration,
    variant === "focus" ? FOCUS_WAVEFORM_WIDTH : INSPECTOR_WAVEFORM_WIDTH,
    WAVEFORM_HEIGHT,
    mediaCacheKey(item.file.modified_at, item.file.size),
    { combined: true },
  );

  return (
    <div className={classNames("video-audio-strip", `video-audio-strip--${variant}`)}>
      <div
        ref={trackRef}
        className="video-audio-strip__track"
        role="slider"
        tabIndex={0}
        aria-label="Audio track position"
        aria-valuemin={0}
        aria-valuemax={Number(duration.toFixed(2))}
        aria-valuenow={Number(Math.min(duration, Math.max(0, time)).toFixed(2))}
        aria-valuetext={formatTimePosition(time)}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onKeyDown={handleKeyDown}
      >
        <AudioWaveform src={waveformSrc} className="video-audio-strip__waveform" />
        <div
          ref={playheadRef}
          className="video-audio-strip__playhead"
          style={{ left: percentPosition(time, duration) }}
          aria-hidden="true"
        />
      </div>
    </div>
  );
}
