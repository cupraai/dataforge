import { formatTimecode } from "@/entities/edit/timecode";
import { memo, useMemo, type CSSProperties } from "react";
import { seconds } from "@/entities/edit/sliderUnits";
import { type Project, type TimeRange } from "@/workspaces/timeline/lib/timeline";
import { iconX } from "@/shared/icons";
import { formatClockDuration } from "@/shared/lib/format";
import { Icon } from "@/shared/ui/Icon";

const STEPS: [step: number, divisions: number][] = [
  [0.5, 5],
  [1, 4],
  [2, 4],
  [5, 5],
  [10, 5],
  [15, 3],
  [30, 6],
  [60, 4],
  [120, 4],
  [300, 5],
  [600, 6],
];
/** Room for one label and the gap before the next. */
const LABEL_PX = 58;
/** Frames get their own ticks once one is this wide. */
const FRAME_TICK_PX = 6;
/** A range narrower than this has no room for its length. */
const RANGE_LABEL_PX = 70;

/**
 * One label every 0.5-600 s as room allows, with frame ticks when wide enough.
 * A half second rounds down to a whole frame, so every label names a frame.
 */
function rulerTicks(pxPerSecond: number, length: number, frameRate: number) {
  const [step, divisions] = STEPS.find(([candidate]) => candidate * pxPerSecond >= LABEL_PX) ?? [
    600, 6,
  ];
  const half = Math.max(1, Math.floor(Math.round(frameRate) / 2)) / frameRate;
  const ticks: number[] = [];
  for (let time = 0; time <= length; time += Math.max(1, step)) {
    ticks.push(time);
    if (step < 1 && time + half <= length) ticks.push(time + half);
  }
  const framePx = pxPerSecond / frameRate;
  return {
    ticks,
    minorPx: framePx >= FRAME_TICK_PX ? framePx : (step * pxPerSecond) / divisions,
    /** Whole seconds need no frames in their labels. */
    withFrames: step < 1,
  };
}

/** Times, markers with their names, and the marked range; `Timeline` handles every press. */
export const TimelineRuler = memo(function TimelineRuler({
  pxPerSecond,
  origin,
  width,
  duration,
  frameRate,
  markers,
  range,
}: {
  pxPerSecond: number;
  /** Where 00:00 is, in pixels. */
  origin: number;
  width: number;
  duration: number;
  frameRate: number;
  markers: Project["markers"];
  range: TimeRange | null;
}) {
  const { ticks, minorPx, withFrames } = useMemo(
    () => rulerTicks(pxPerSecond, (width - origin) / pxPerSecond, frameRate),
    [frameRate, origin, pxPerSecond, width],
  );
  const at = (time: number) => origin + time * pxPerSecond;
  const rangeWidth = range ? (range.end - range.start) * pxPerSecond : 0;
  return (
    <div
      className="video-timeline__ticks"
      style={{ width, "--minor-tick": `${minorPx}px` } as CSSProperties}
    >
      <span className="video-timeline__after" style={{ left: at(duration) }} aria-hidden="true" />
      {ticks.map((tick) => (
        <span key={tick} className="video-timeline__tick" style={{ left: at(tick) }}>
          {withFrames ? formatTimecode(tick, frameRate) : formatClockDuration(tick)}
        </span>
      ))}
      {markers.map((marker, index) => {
        const next = markers.at(index + 1);
        const name = marker.name || `Marker ${index + 1}`;
        return (
          <button
            key={marker.id}
            type="button"
            className="video-timeline__marker"
            style={{
              left: Math.round(at(marker.time)),
              maxWidth: next && Math.max(3, (next.time - marker.time) * pxPerSecond - 2),
            }}
            data-marker={marker.id}
            aria-label={`${name}, ${formatTimecode(marker.time, frameRate)}`}
            tabIndex={-1}
          >
            <span>{name}</span>
          </button>
        );
      })}
      {range && (
        <span
          className="video-timeline__ruler-range"
          style={{ left: at(range.start), width: rangeWidth }}
        >
          {(["start", "end"] as const).map((edge) => (
            <span
              key={edge}
              className={`video-timeline__range-edge video-timeline__range-edge--${edge}`}
              data-range-edge={edge}
              aria-hidden="true"
            />
          ))}
          {rangeWidth > RANGE_LABEL_PX && (
            <span className="video-timeline__range-length">
              {seconds.format(range.end - range.start)}
              <button type="button" data-range-clear aria-label="Clear the range" tabIndex={-1}>
                <Icon icon={iconX} />
              </button>
            </span>
          )}
        </span>
      )}
    </div>
  );
});
