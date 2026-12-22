import { useMemo, useRef, useState, type PointerEvent } from "react";
import { iconChartBar, iconSpline } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { SegmentedControl, type SegmentOption } from "@/shared/ui/SegmentedControl";
import { Tooltip } from "@/shared/ui/Tooltip";

export type ColorChannel = "r" | "g" | "b" | "l";
export type ColorGraphView = "hist" | "curve";

/** Transforms sRGB 0..1 RGB values into adjusted sRGB 0..1 values in place. */
export type ColorTransform = (
  r: number,
  g: number,
  b: number,
  out: [number, number, number],
) => void;

interface ColorGraphProps {
  /** Sampled RGBA pixel buffer of the picture; omit or pass `null` when unavailable. */
  pixels: Uint8ClampedArray | null;
  /** Per-pixel color transform matching the live preview (defaults to identity). */
  transform?: ColorTransform;
  view?: ColorGraphView;
  onViewChange?: (view: ColorGraphView) => void;
  hiddenChannels?: readonly ColorChannel[];
  onHiddenChannelsChange?: (hidden: ColorChannel[]) => void;
  className?: string;
}

const CHANNELS: readonly { key: ColorChannel; short: string; name: string }[] = [
  { key: "r", short: "R", name: "Red" },
  { key: "g", short: "G", name: "Green" },
  { key: "b", short: "B", name: "Blue" },
  { key: "l", short: "Light", name: "Light, all three combined" },
];

const VIEW_OPTIONS: readonly SegmentOption<ColorGraphView>[] = [
  { value: "hist", label: "Levels", icon: iconChartBar, hint: "Levels in the picture" },
  { value: "curve", label: "Curves", icon: iconSpline, hint: "What the settings do" },
];

const BINS = 64;
const WIDTH = 256;
const HEIGHT = 100;

const identityTransform: ColorTransform = (r, g, b, out) => {
  out[0] = r;
  out[1] = g;
  out[2] = b;
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function luma(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function computeHistogram(
  pixels: Uint8ClampedArray,
  transform: ColorTransform,
): readonly Float32Array[] {
  const counts = [0, 1, 2, 3].map(() => new Float32Array(BINS));
  const out: [number, number, number] = [0, 0, 0];
  const binOf = (v: number) => Math.min(BINS - 1, Math.max(0, Math.floor(v * BINS)));

  for (let i = 0; i < pixels.length; i += 4) {
    transform(pixels[i] / 255, pixels[i + 1] / 255, pixels[i + 2] / 255, out);
    counts[0][binOf(out[0])] += 1;
    counts[1][binOf(out[1])] += 1;
    counts[2][binOf(out[2])] += 1;
    counts[3][binOf(luma(out[0], out[1], out[2]))] += 1;
  }

  const smoothed = counts.map((channel) =>
    channel.map((v, idx) => (v * 2 + (channel[idx - 1] ?? v) + (channel[idx + 1] ?? v)) / 4),
  );

  // Pure black and white spikes can flatten the rest of the histogram; scale against inner bins.
  let peak = 1;
  for (const channel of smoothed) {
    for (let i = 1; i < channel.length - 1; i += 1) {
      if (channel[i] > peak) peak = channel[i];
    }
  }

  return smoothed.map((channel) => channel.map((v) => Math.min(1, v / peak)));
}

function computeCurves(transform: ColorTransform): readonly number[][] {
  const out: [number, number, number] = [0, 0, 0];
  const curves: number[][] = [[], [], [], []];
  for (let i = 0; i <= BINS; i += 1) {
    const level = Math.min(255, i * 4) / 255;
    transform(level, level, level, out);
    curves[0].push(clamp(out[0], 0, 1));
    curves[1].push(clamp(out[1], 0, 1));
    curves[2].push(clamp(out[2], 0, 1));
    curves[3].push(clamp(luma(out[0], out[1], out[2]), 0, 1));
  }
  return curves;
}

/** Red, green, blue, and light levels histogram or response curves for the Color editor tool. */
export function ColorGraph({
  pixels,
  transform = identityTransform,
  view: controlledView,
  onViewChange,
  hiddenChannels: controlledHidden,
  onHiddenChannelsChange,
  className,
}: ColorGraphProps) {
  const [uncontrolledView, setUncontrolledView] = useState<ColorGraphView>("hist");
  const [uncontrolledHidden, setUncontrolledHidden] = useState<ColorChannel[]>([]);
  const [pointer, setPointer] = useState<number | null>(null);
  const plotRef = useRef<HTMLDivElement>(null);

  const view = controlledView ?? uncontrolledView;
  const hidden = controlledHidden ?? uncontrolledHidden;
  const setView = (next: ColorGraphView) => {
    if (controlledView === undefined) setUncontrolledView(next);
    onViewChange?.(next);
  };
  const toggleChannel = (channel: ColorChannel) => {
    const next = hidden.includes(channel)
      ? hidden.filter((item) => item !== channel)
      : [...hidden, channel];
    if (controlledHidden === undefined) setUncontrolledHidden(next);
    onHiddenChannelsChange?.(next);
  };

  const levels = useMemo(
    () => (pixels && pixels.length >= 4 ? computeHistogram(pixels, transform) : null),
    [pixels, transform],
  );
  const curves = useMemo(() => computeCurves(transform), [transform]);

  const isHistogram = view === "hist";
  const series = isHistogram ? levels : curves;
  const sampleCount = series ? series[0].length : 0;

  const toX = (index: number) => (sampleCount > 1 ? (index / (sampleCount - 1)) * WIDTH : 0);
  const toY = (value: number) => HEIGHT - 2 - value * (HEIGHT - 6);
  const toLinePath = (values: ArrayLike<number>) => {
    const points: string[] = [];
    for (let i = 0; i < values.length; i += 1) {
      points.push(`${toX(i).toFixed(1)} ${toY(values[i]).toFixed(1)}`);
    }
    return `M${points.join("L")}`;
  };

  const visible = CHANNELS.map((channel, index) => ({ channel, index })).filter(
    ({ channel }) => !hidden.includes(channel.key),
  );

  // Draw light behind R/G/B so colored lines stay crisp on top.
  const drawOrder = [...visible].sort(
    (a, b) => Number(b.channel.key === "l") - Number(a.channel.key === "l"),
  );

  const reading =
    pointer === null || !series || sampleCount < 2
      ? null
      : (() => {
          const index = Math.round(pointer * (sampleCount - 1));
          return {
            x: toX(index),
            level: Math.round((index / (sampleCount - 1)) * 255),
            values: series.map((channel) => channel[index]),
          };
        })();

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const rect = plotRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    setPointer(clamp((event.clientX - rect.left) / rect.width, 0, 1));
  };

  return (
    <figure className={classNames("color-graph", className)}>
      <div
        ref={plotRef}
        className="color-graph__plot"
        role="img"
        aria-label={
          isHistogram
            ? "Red, green, blue and light levels of the picture with these settings"
            : "What these settings do to red, green, blue and light"
        }
        onPointerMove={handlePointerMove}
        onPointerLeave={() => setPointer(null)}
      >
        <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
          <path
            className="color-graph__grid"
            d={
              `M${WIDTH / 4} 0V${HEIGHT}M${WIDTH / 2} 0V${HEIGHT}M${(WIDTH * 3) / 4} 0V${HEIGHT}` +
              (isHistogram ? "" : `M0 ${toY(0)}L${WIDTH} ${toY(1)}`)
            }
          />
          {series && (
            <g className="color-graph__mix">
              {isHistogram &&
                visible
                  .filter(({ channel }) => channel.key !== "l")
                  .map(({ channel, index }) => (
                    <path
                      key={`fill-${channel.key}`}
                      className={`color-graph__fill color-graph__fill--${channel.key}`}
                      d={`${toLinePath(series[index])}L${WIDTH} ${HEIGHT}L0 ${HEIGHT}Z`}
                    />
                  ))}
              {drawOrder.map(({ channel, index }) => (
                <path
                  key={`line-${channel.key}`}
                  className={`color-graph__line color-graph__line--${channel.key}`}
                  d={toLinePath(series[index])}
                />
              ))}
            </g>
          )}
          {reading && <path className="color-graph__cross" d={`M${reading.x} 0V${HEIGHT}`} />}
        </svg>
        {reading &&
          !isHistogram &&
          visible.map(({ channel, index }) => (
            <span
              key={`dot-${channel.key}`}
              className={`color-graph__dot color-graph__dot--${channel.key}`}
              style={{
                left: `${(reading.x / WIDTH) * 100}%`,
                top: `${toY(reading.values[index])}%`,
              }}
              aria-hidden="true"
            />
          ))}
        <figcaption className="color-graph__caption">
          {reading ? (
            isHistogram ? (
              `Level ${reading.level}`
            ) : (
              <>
                <span>{reading.level} becomes</span>
                {visible.map(({ channel, index }) => (
                  <span key={channel.key}>
                    <strong>{channel.key === "l" ? "Light" : channel.short}</strong>{" "}
                    {Math.round(reading.values[index] * 255)}
                  </span>
                ))}
              </>
            )
          ) : isHistogram ? (
            "Levels in the picture"
          ) : (
            "Before to after"
          )}
        </figcaption>
      </div>
      <div className="color-graph__bar">
        {CHANNELS.map((channel) => {
          const shown = !hidden.includes(channel.key);
          return (
            <Tooltip
              key={channel.key}
              content={`${channel.name}: ${shown ? "shown" : "hidden"}`}
              placement="top"
            >
              <button
                type="button"
                className={`color-graph__channel color-graph__channel--${channel.key}`}
                aria-pressed={shown}
                aria-label={channel.name}
                onClick={() => toggleChannel(channel.key)}
              >
                <span className="color-graph__swatch" aria-hidden="true" />
                {channel.short}
              </button>
            </Tooltip>
          );
        })}
        <span className="color-graph__spacer" />
        <SegmentedControl
          label="Graph view"
          size="sm"
          icons
          value={view}
          options={VIEW_OPTIONS}
          onChange={setView}
        />
      </div>
    </figure>
  );
}
