import { IconButton } from "@/shared/ui/IconButton";
import { useCallback, useRef, type CSSProperties, type PointerEvent, type RefObject } from "react";
import { iconPause, iconPlay, iconVolume2, iconVolumeX } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatDurationPrecise, formatTimePosition } from "@/shared/lib/format";
import { outputTime, trackPercent } from "@/features/editing/video/videoEdit";
import { filmstripUrl } from "@/entities/project/api/videoProjects";
import { useElementWidth } from "@/shared/hooks/useElementWidth";
import { AudioWaveform } from "@/entities/asset/ui/AudioWaveform";

const COARSE_STEP_SECONDS = 1;

type Handle = "start" | "end";

export interface TrimFramesSource {
  path: string;
  /** Changes with the file, so an edited clip's frames are drawn anew. */
  version: string;
  /** Width over height of one frame. */
  aspect: number;
}

const FRAMES_HEIGHT = 50;
const STACKED_FRAMES_HEIGHT = 36;
const MIN_FRAMES = 4;
const MAX_FRAMES = 16;

/** The clip as a strip of pictures, as many as fit the track in their own shape. */
function TrimFrames({
  source,
  duration,
  trackRef,
  height = FRAMES_HEIGHT,
}: {
  source: TrimFramesSource;
  duration: number;
  trackRef: RefObject<HTMLDivElement | null>;
  height?: number;
}) {
  const width = useElementWidth(trackRef);
  if (width === 0) return null;
  const fitting = Math.round(width / (height * source.aspect));
  const count = Math.min(MAX_FRAMES, Math.max(MIN_FRAMES, fitting));
  return (
    <img
      src={filmstripUrl(source.path, 0, duration, count, height, source.version, true)}
      alt=""
      draggable={false}
      className="video-edit-timeline__frames"
    />
  );
}

interface VideoEditTimelineProps {
  duration: number;
  trimStart: number;
  trimEnd: number;
  /** Retime factor, for the readouts only — every trim value here stays in source seconds. */
  speed: number;
  /** Seconds a source frame occupies; one arrow press moves a handle by exactly this. */
  frameDuration: number;
  playheadTime: number;
  /** Playback drives the marker through this node without a React render per frame. */
  playheadRef?: RefObject<HTMLDivElement | null>;
  playing: boolean;
  /** Without a mute toggle the button is left out: the audio edit is all sound. */
  muted?: boolean;
  ready: boolean;
  disabled: boolean;
  onTrimStartChange: (seconds: number) => void;
  onTrimEndChange: (seconds: number) => void;
  onSeek: (seconds: number) => void;
  onTogglePlay: () => void;
  onToggleMuted?: () => void;
  /** Drawn behind the trim band; the sound's own picture of what a trim keeps. */
  waveformUrl?: string;
  /** The untouched clip, whose frames are drawn behind the trim band. */
  frames?: TrimFramesSource;
  /** Output seconds, drawn as ramps at the ends of the kept band. */
  fadeIn?: number;
  fadeOut?: number;
  /** Dims the audio waveform lane when the clip is muted in the edit. */
  audioMuted?: boolean;
  /** Omits play/mute buttons when the surrounding editor bar hosts playback controls. */
  hideControls?: boolean;
  /** Visual variant inside the new editor workspace. */
  variant?: "default" | "bar" | "stage-audio";
}

export function VideoEditTimeline({
  duration,
  trimStart,
  trimEnd,
  speed,
  frameDuration,
  playheadTime,
  playheadRef,
  playing,
  muted,
  ready,
  disabled,
  onTrimStartChange,
  onTrimEndChange,
  onSeek,
  onTogglePlay,
  onToggleMuted,
  waveformUrl,
  frames,
  fadeIn = 0,
  fadeOut = 0,
  audioMuted = false,
  hideControls = false,
  variant = "default",
}: VideoEditTimelineProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  // Where the handle was grabbed, so it slides with the pointer instead of centring on it.
  const grabOffsetRef = useRef(0);
  const locked = !ready || disabled;
  const span = ready && duration > 0 ? duration : 1;

  const secondsAt = useCallback(
    (clientX: number): number => {
      const track = trackRef.current;
      if (!track) return 0;
      const bounds = track.getBoundingClientRect();
      if (bounds.width <= 0) return 0;
      const fraction = (clientX - bounds.left) / bounds.width;
      return Math.min(duration, Math.max(0, fraction * duration));
    },
    [duration],
  );

  const handlePointerDown = useCallback(
    (event: PointerEvent<HTMLButtonElement>) => {
      if (locked) return;
      // preventDefault kills drag-selection and focus; the handle must take it or arrows navigate.
      event.preventDefault();
      const bounds = event.currentTarget.getBoundingClientRect();
      grabOffsetRef.current = event.clientX - (bounds.left + bounds.width / 2);
      event.currentTarget.focus();
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    [locked],
  );

  const handlePointerMove = useCallback(
    (handle: Handle) => (event: PointerEvent<HTMLButtonElement>) => {
      if (locked || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
      const seconds = secondsAt(event.clientX - grabOffsetRef.current);
      if (handle === "start") {
        onTrimStartChange(seconds);
      } else {
        onTrimEndChange(seconds);
      }
    },
    [locked, onTrimEndChange, onTrimStartChange, secondsAt],
  );

  const handleKeyDown = useCallback(
    (handle: Handle, value: number) => (event: React.KeyboardEvent<HTMLButtonElement>) => {
      if (locked) return;
      const step = event.shiftKey ? COARSE_STEP_SECONDS : frameDuration;
      const change = handle === "start" ? onTrimStartChange : onTrimEndChange;

      if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
        change(value - step);
      } else if (event.key === "ArrowRight" || event.key === "ArrowUp") {
        change(value + step);
      } else if (event.key === "Home") {
        change(0);
      } else if (event.key === "End") {
        change(duration);
      } else {
        return;
      }
      event.preventDefault();
    },
    [duration, frameDuration, locked, onTrimEndChange, onTrimStartChange],
  );

  const handleTrackPointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (locked || event.target !== event.currentTarget) return;
      onSeek(secondsAt(event.clientX));
    },
    [locked, onSeek, secondsAt],
  );

  const percent = (seconds: number) => trackPercent(seconds, span);
  const stackedAv = Boolean(frames && waveformUrl);

  return (
    <div
      className={classNames(
        "video-edit-timeline",
        waveformUrl && !frames && "video-edit-timeline--sound",
        stackedAv && "video-edit-timeline--av",
        variant === "bar" && "video-edit-timeline--bar",
        variant === "stage-audio" && "video-edit-timeline--stage-audio",
      )}
    >
      {!hideControls && (
        <IconButton
          icon={playing ? iconPause : iconPlay}
          label={playing ? "Pause preview" : "Play preview"}
          shape="round"
          onClick={onTogglePlay}
          disabled={locked}
        />
      )}

      {!hideControls && onToggleMuted && (
        <IconButton
          icon={muted ? iconVolumeX : iconVolume2}
          label={muted ? "Unmute preview" : "Mute preview"}
          size="xs"
          shape="round"
          className="video-edit-timeline__mute"
          onClick={onToggleMuted}
        />
      )}

      <div
        ref={trackRef}
        className="video-edit-timeline__track"
        style={
          {
            "--trim-start": percent(trimStart),
            "--trim-end": percent(trimEnd),
            "--playhead": percent(playheadTime),
            // Fades are output seconds; the track is source seconds.
            "--fade-in-end": percent(Math.min(trimEnd, trimStart + fadeIn * speed)),
            "--fade-out-start": percent(Math.max(trimStart, trimEnd - fadeOut * speed)),
          } as CSSProperties
        }
        onPointerDown={handleTrackPointerDown}
        role="group"
        aria-label="Trim range"
      >
        {stackedAv && frames && waveformUrl ? (
          <>
            <div className="video-edit-timeline__film-lane">
              {ready && (
                <TrimFrames
                  source={frames}
                  duration={duration}
                  trackRef={trackRef}
                  height={STACKED_FRAMES_HEIGHT}
                />
              )}
            </div>
            <div
              className={classNames(
                "video-edit-timeline__audio-lane",
                audioMuted && "video-edit-timeline__audio-lane--muted",
              )}
            >
              <AudioWaveform src={waveformUrl} className="video-edit-timeline__waveform" />
              {!audioMuted && fadeIn > 0 && (
                <div className="video-edit-timeline__fade video-edit-timeline__fade--in" />
              )}
              {!audioMuted && fadeOut > 0 && (
                <div className="video-edit-timeline__fade video-edit-timeline__fade--out" />
              )}
            </div>
          </>
        ) : (
          <>
            {waveformUrl && (
              <AudioWaveform src={waveformUrl} className="video-edit-timeline__waveform" />
            )}
            {frames && ready && (
              <TrimFrames source={frames} duration={duration} trackRef={trackRef} />
            )}
            {fadeIn > 0 && (
              <div className="video-edit-timeline__fade video-edit-timeline__fade--in" />
            )}
            {fadeOut > 0 && (
              <div className="video-edit-timeline__fade video-edit-timeline__fade--out" />
            )}
          </>
        )}
        <div className="video-edit-timeline__dropped video-edit-timeline__dropped--head" />
        <div className="video-edit-timeline__dropped video-edit-timeline__dropped--tail" />
        <div className="video-edit-timeline__selection" />
        <div ref={playheadRef} className="video-edit-timeline__playhead" />
        <button
          type="button"
          className="video-edit-timeline__handle video-edit-timeline__handle--start"
          role="slider"
          aria-label="Trim start"
          aria-valuemin={0}
          aria-valuemax={ready ? outputTime(duration, speed) : 0}
          aria-valuenow={outputTime(trimStart, speed)}
          aria-valuetext={formatTimePosition(outputTime(trimStart, speed))}
          disabled={locked}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove("start")}
          onKeyDown={handleKeyDown("start", trimStart)}
        />
        <button
          type="button"
          className="video-edit-timeline__handle video-edit-timeline__handle--end"
          role="slider"
          aria-label="Trim end"
          aria-valuemin={0}
          aria-valuemax={ready ? outputTime(duration, speed) : 0}
          aria-valuenow={outputTime(trimEnd, speed)}
          aria-valuetext={formatDurationPrecise(outputTime(trimEnd, speed))}
          disabled={locked}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove("end")}
          onKeyDown={handleKeyDown("end", trimEnd)}
        />
      </div>

      {/* The bar takes the whole width; its times stand in the settings and the footer. */}
      {variant !== "bar" && (
        <span className="video-edit-timeline__times">
          <span className="video-edit-timeline__span">
            {formatTimePosition(outputTime(trimStart, speed))} -{" "}
            {formatDurationPrecise(outputTime(trimEnd, speed))}
          </span>
          <span className="video-edit-timeline__total">
            of {ready ? formatDurationPrecise(outputTime(duration, speed)) : "--"}
          </span>
        </span>
      )}
    </div>
  );
}
