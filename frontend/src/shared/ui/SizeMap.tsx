import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useElementWidth } from "@/shared/hooks/useElementWidth";
import { classNames } from "@/shared/lib/classNames";
import { formatCount } from "@/shared/lib/format";

export interface SizeMapPoint {
  width: number;
  height: number;
}

export interface SizeMapBucket extends SizeMapPoint {
  count: number;
}

interface SizeMapProps {
  items: readonly SizeMapPoint[];
  onPick?: (bucket: SizeMapBucket) => void;
  height?: number;
  /** Pixel area below which dots highlight in attention amber (default ~0.9 MP, 1 MP threshold). */
  thresholdPixels?: number;
  label?: string;
  className?: string;
}

const PAD_LEFT = 34;
const PAD_RIGHT = 10;
const PAD_TOP = 10;
const PAD_BOTTOM = 24;
const ONE_MEGAPIXEL = 1024 * 1024;
const GRID_STOPS = [1024, 2048, 3072] as const;

function pluralFiles(count: number): string {
  return count === 1 ? "1 file" : `${formatCount(count)} files`;
}

/** Scatter plot of image dimensions over a dashed 1 MP training threshold curve. */
export function SizeMap({
  items,
  onPick,
  height = 260,
  thresholdPixels = 943_718,
  label = "Picture sizes, width against height",
  className,
}: SizeMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const width = useElementWidth(containerRef);
  const [active, setActive] = useState<SizeMapBucket | null>(null);

  const { buckets, maxSide } = useMemo(() => {
    const grouped = new Map<string, SizeMapBucket>();
    let largest = 2600;
    for (const item of items) {
      if (item.width <= 0 || item.height <= 0) continue;
      largest = Math.max(largest, item.width, item.height);
      const key = `${item.width}x${item.height}`;
      const existing = grouped.get(key);
      if (existing) existing.count += 1;
      else grouped.set(key, { width: item.width, height: item.height, count: 1 });
    }
    return { buckets: [...grouped.values()], maxSide: largest * 1.05 };
  }, [items]);

  const toX = (value: number) => PAD_LEFT + (value / maxSide) * (width - PAD_LEFT - PAD_RIGHT);
  const toY = (value: number) =>
    height - PAD_BOTTOM - (value / maxSide) * (height - PAD_TOP - PAD_BOTTOM);

  const curvePath = useMemo(() => {
    if (width <= 0) return "";
    const parts: string[] = [];
    for (let i = 0; i < 60; i += 1) {
      const w = 420 + (i * (maxSide - 420)) / 60;
      const h = Math.min(maxSide, ONE_MEGAPIXEL / w);
      parts.push(`${toX(w).toFixed(1)},${toY(h).toFixed(1)}`);
    }
    return `M${parts.join("L")}`;
    // `toX` and `toY` derive purely from `width`, `height`, and `maxSide`.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [width, height, maxSide]);

  const handleDotKeyDown = (event: KeyboardEvent<SVGCircleElement>, bucket: SizeMapBucket) => {
    if (!onPick) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onPick(bucket);
    }
  };

  return (
    <div ref={containerRef} className={classNames("size-map", className)}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={label}>
          {GRID_STOPS.filter((stop) => stop < maxSide).map((stop) => (
            <g key={stop}>
              <line
                className="size-map__grid"
                x1={toX(stop)}
                x2={toX(stop)}
                y1={PAD_TOP}
                y2={height - PAD_BOTTOM}
              />
              <line
                className="size-map__grid"
                x1={PAD_LEFT}
                x2={width - PAD_RIGHT}
                y1={toY(stop)}
                y2={toY(stop)}
              />
              <text className="size-map__axis" x={toX(stop)} y={height - 8} textAnchor="middle">
                {stop}
              </text>
              <text className="size-map__axis" x={PAD_LEFT - 6} y={toY(stop) + 4} textAnchor="end">
                {stop}
              </text>
            </g>
          ))}
          <path className="size-map__threshold" d={curvePath} />
          <text
            className="size-map__axis"
            x={toX(maxSide) - 6}
            y={toY(ONE_MEGAPIXEL / maxSide) - 8}
            textAnchor="end"
          >
            1 MP training size
          </text>
          {buckets.map((bucket) => {
            const area = bucket.width * bucket.height;
            const low = area < thresholdPixels;
            const dotLabel = `${bucket.width} × ${bucket.height}, ${pluralFiles(bucket.count)}`;
            return (
              <circle
                key={`${bucket.width}x${bucket.height}`}
                className={classNames(
                  "size-map__dot",
                  low && "size-map__dot--low",
                  Boolean(onPick) && "size-map__dot--interactive",
                )}
                cx={toX(bucket.width)}
                cy={toY(bucket.height)}
                r={4 + Math.sqrt(bucket.count) * 1.3}
                tabIndex={onPick ? 0 : undefined}
                role={onPick ? "button" : undefined}
                aria-label={onPick ? dotLabel : undefined}
                onMouseEnter={() => setActive(bucket)}
                onMouseLeave={() => setActive((prev) => (prev === bucket ? null : prev))}
                onFocus={() => setActive(bucket)}
                onBlur={() => setActive((prev) => (prev === bucket ? null : prev))}
                onClick={onPick ? () => onPick(bucket) : undefined}
                onKeyDown={onPick ? (event) => handleDotKeyDown(event, bucket) : undefined}
              />
            );
          })}
        </svg>
      )}
      {active && width > 0 && (
        <div
          className="size-map__tip"
          role="tooltip"
          style={{
            left: `${Math.min(width - 12, Math.max(12, toX(active.width)))}px`,
            top: `${Math.max(4, toY(active.height) - 10)}px`,
          }}
        >
          {`${active.width} × ${active.height}: ${pluralFiles(active.count)}`}
        </div>
      )}
    </div>
  );
}
