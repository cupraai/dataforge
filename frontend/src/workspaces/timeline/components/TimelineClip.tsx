import { formatTimecode } from "@/entities/edit/timecode";
import { memo } from "react";
import {
  clipValueAt,
  keyframeTimes,
  noKeyframes,
  type AnimatedProperty,
} from "@/workspaces/timeline/lib/keyframes";
import type { SourceLocation } from "@/workspaces/timeline/lib/previewEngine";
import { percent, seconds } from "@/entities/edit/sliderUnits";
import { clipEnd, type Clip, type TimeRange } from "@/workspaces/timeline/lib/timeline";
import { iconCircleAlert, iconType } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { Icon } from "@/shared/ui/Icon";
import { ClipPicture } from "./ClipPicture";

/** What is left of the lane's height for the clip in it. */
export const CLIP_INSET_PX = 5;
/** Narrower than this, a clip is small, and a name has too little room to say anything. */
const SMALL_CLIP_PX = 34;
const HANDLES_FROM_PX = 40;
const WIDE_CLIP_PX = 90;
/** Below this height the volume line would leave no room to grab the clip. */
const VOLUME_FROM_PX = 34;
/** The speed is written beside the name when both fit. */
const SPEED_FROM_PX = 128;

const ANIMATED_PROPERTIES = Object.keys(noKeyframes()) as AnimatedProperty[];

interface TimelineClipProps {
  clip: Clip;
  label: string;
  /** Off for a video's own sound right under it, whose name is already there. */
  named: boolean;
  location: SourceLocation | undefined;
  sourceDuration: number | null;
  frameRate: number;
  pxPerSecond: number;
  levelPx: number;
  view: TimeRange;
  /** Where the clip starts, in the lanes' own pixels. */
  left: number;
  laneHeight: number;
  /** On a folded track: the name alone, so no pictures are fetched. */
  folded: boolean;
  selected: boolean;
  /** Linked to a selected clip, so it moves along. */
  mate: boolean;
  /** Seconds it dissolves or crosses over with its neighbors, which its name keeps clear of. */
  crossIn: number;
  crossOut: number;
  dissolveOut: number;
}

/**
 * One clip with everything on it that can be dragged. What a press or a key does is told apart by
 * the ``data-`` attributes in `Timeline`, so a clip is drawn again only when it changes itself.
 */
export const TimelineClip = memo(function TimelineClip({
  clip,
  label,
  named,
  location,
  sourceDuration,
  frameRate,
  pxPerSecond,
  levelPx,
  view,
  left,
  laneHeight,
  folded,
  selected,
  mate,
  crossIn,
  crossOut,
  dissolveOut,
}: TimelineClipProps) {
  const width = Math.max(3, clip.duration * pxPerSecond);
  const sound = clip.kind === "audio";
  const missing = clip.kind !== "title" && (!location || location.missing);
  const small = width < SMALL_CLIP_PX;
  // On a picture the name has a ground of its own, so only there may a fade run under it.
  const plain = sound || clip.kind === "title";
  const leadPx = Math.min(width * 0.6, Math.max(crossIn, plain ? clip.fade_in : 0) * pxPerSecond);
  const tailPx = dissolveOut * pxPerSecond;
  const namePx = width - leadPx - tailPx;
  // The handles of a chosen clip take part in the Tab order, after the clip itself.
  const tabIndex = selected ? 0 : -1;
  const time = (at: number) => formatTimecode(at, frameRate);
  const fadeWidth = (length: number) => Math.min(width, length * pxPerSecond);
  return (
    <div
      className={classNames(
        "video-timeline__clip",
        `video-timeline__clip--${clip.kind}`,
        selected && "video-timeline__clip--selected",
        mate && "video-timeline__clip--mate",
        missing && "video-timeline__clip--missing",
        small && "video-timeline__clip--small",
        width > WIDE_CLIP_PX && "video-timeline__clip--wide",
      )}
      style={{ left, width }}
      data-clip={clip.id}
    >
      <div
        className="video-timeline__face"
        role="button"
        tabIndex={0}
        aria-pressed={selected}
        aria-label={`${label}, ${time(clip.start)} to ${time(clipEnd(clip))}${
          missing ? ", missing" : ""
        }`}
      >
        {!folded && !missing && location && (
          <ClipPicture
            clip={clip}
            location={location}
            pxPerSecond={pxPerSecond}
            levelPx={levelPx}
            view={view}
            sourceDuration={sourceDuration}
            height={laneHeight - CLIP_INSET_PX}
            crossIn={crossIn}
            crossOut={crossOut}
          />
        )}
        {clip.fade_in > 0 && (
          <span
            className="video-timeline__fade video-timeline__fade--in"
            style={{ width: fadeWidth(clip.fade_in) }}
          />
        )}
        {clip.fade_out > 0 && (
          <span
            className="video-timeline__fade video-timeline__fade--out"
            style={{ width: fadeWidth(clip.fade_out) }}
          />
        )}
        {named && namePx >= SMALL_CLIP_PX && (
          <span
            className="video-timeline__label"
            style={{ marginLeft: leadPx, marginRight: tailPx }}
          >
            {clip.kind === "title" && <Icon icon={iconType} />}
            {missing && <Icon icon={iconCircleAlert} />}
            <span className="video-timeline__name">{label}</span>
            {clip.speed !== 1 && namePx > SPEED_FROM_PX && (
              <span className="video-timeline__speed">{Number(clip.speed.toFixed(2))}×</span>
            )}
          </span>
        )}
      </div>

      {sound && !folded && laneHeight > VOLUME_FROM_PX && (
        <VolumeLine clip={clip} width={width} label={label} tabIndex={tabIndex} />
      )}
      {!folded &&
        keyframeTimes(clip, ANIMATED_PROPERTIES).map((at, index) => (
          <span
            key={index}
            className="video-timeline__key"
            style={{ left: (at - clip.start) * pxPerSecond }}
            data-key={at}
            role="slider"
            tabIndex={tabIndex}
            aria-label={`Keyframe of ${label}`}
            aria-valuemin={clip.start}
            aria-valuemax={clipEnd(clip)}
            aria-valuenow={at}
            aria-valuetext={time(at)}
          />
        ))}
      {!folded &&
        width > HANDLES_FROM_PX &&
        (["in", "out"] as const).map((side) => {
          const length = side === "in" ? clip.fade_in : clip.fade_out;
          const from = fadeWidth(length);
          return (
            <span
              key={side}
              className={`video-timeline__fade-grip video-timeline__fade-grip--${side}`}
              style={{ left: side === "in" ? from : width - from }}
              data-fade={side}
              role="slider"
              tabIndex={tabIndex}
              aria-label={`Fade ${side} of ${label}`}
              aria-valuemin={0}
              aria-valuemax={clip.duration}
              aria-valuenow={length}
              aria-valuetext={seconds.format(length)}
            />
          );
        })}
      {(["start", "end"] as const).map((edge) => {
        const at = edge === "start" ? clip.start : clipEnd(clip);
        return (
          <span
            key={edge}
            className={`video-timeline__edge video-timeline__edge--${edge}`}
            data-edge={edge}
            role="slider"
            tabIndex={tabIndex}
            aria-label={`${edge === "start" ? "Start" : "End"} of ${label}`}
            aria-valuemin={0}
            aria-valuemax={Math.max(at, clipEnd(clip))}
            aria-valuenow={at}
            aria-valuetext={time(at)}
          />
        );
      })}
    </div>
  );
});

/** Pixels between the line's points; eased stretches need more of them than there are keyframes. */
const LINE_STEP_PX = 5;
const LINE_MAX_STEPS = 160;

/** The clip's volume as a line over its sound: the middle is 100%, the top 200%. */
function VolumeLine({
  clip,
  width,
  label,
  tabIndex,
}: {
  clip: Clip;
  width: number;
  label: string;
  tabIndex: number;
}) {
  const steps =
    clip.keyframes.gain.length > 0
      ? Math.max(2, Math.min(LINE_MAX_STEPS, Math.ceil(width / LINE_STEP_PX)))
      : 1;
  const points = Array.from({ length: steps + 1 }, (_, index) => {
    const share = index / steps;
    const gain = clipValueAt(clip, "gain", clip.start + share * clip.duration);
    return `${(share * 100).toFixed(2)},${(100 - gain * 50).toFixed(2)}`;
  });
  const middle = clipValueAt(clip, "gain", clip.start + clip.duration / 2);
  return (
    <>
      <svg
        className="video-timeline__volume"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <polyline points={points.join(" ")} vectorEffect="non-scaling-stroke" />
      </svg>
      <span
        className="video-timeline__volume-grip"
        style={{ top: `${100 - middle * 50}%` }}
        data-volume
        role="slider"
        aria-orientation="vertical"
        tabIndex={tabIndex}
        aria-label={`Volume of ${label}`}
        aria-valuemin={0}
        aria-valuemax={200}
        aria-valuenow={Math.round(middle * 100)}
        aria-valuetext={percent.format(middle)}
      />
    </>
  );
}
