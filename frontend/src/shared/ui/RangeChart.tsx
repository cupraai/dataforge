import { useMemo, useRef, useState, type PointerEvent } from "react";
import { classNames } from "@/shared/lib/classNames";
import { formatCount } from "@/shared/lib/format";
import { Tooltip } from "@/shared/ui/Tooltip";

export type ChartRange = readonly [number, number | null];

interface RangeChartProps {
  values: readonly number[];
  /** Monotonic bin boundaries; the final bin extends to infinity. */
  bins: readonly number[];
  /** Currently selected range, or `null` for all values. */
  value: ChartRange | null;
  onChange?: (range: ChartRange | null) => void;
  formatValue?: (value: number) => string;
  height?: number;
  unit?: string;
  label: string;
  className?: string;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function pluralFiles(count: number): string {
  return count === 1 ? "1 file" : `${formatCount(count)} files`;
}

/**
 * Interactive histogram: click a bar or brush across bars to select a range; selecting the active
 * range again clears it.
 */
export function RangeChart({
  values,
  bins,
  value,
  onChange,
  formatValue = (v) => String(v),
  height = 64,
  unit = "",
  label,
  className,
}: RangeChartProps) {
  const [live, setLive] = useState<[number, number] | null>(null);
  const barsRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ anchor: number; range: [number, number] } | null>(null);

  const counts = useMemo(() => {
    const binCount = Math.max(0, bins.length - 1);
    const totals = Array<number>(binCount).fill(0);
    for (const raw of values) {
      let bucket = -1;
      for (let i = 0; i < binCount; i += 1) {
        if (raw >= bins[i] && raw < bins[i + 1]) {
          bucket = i;
          break;
        }
      }
      if (bucket < 0 && binCount > 0 && raw >= bins[bins.length - 1]) {
        bucket = binCount - 1;
      }
      if (bucket >= 0) totals[bucket] += 1;
    }
    return totals;
  }, [values, bins]);

  const binCount = counts.length;
  const maxCount = Math.max(1, ...counts);

  const activeIndices: [number, number] | null = useMemo(() => {
    if (live) return live;
    if (!value || binCount === 0) return null;
    const start = bins.findIndex((edge) => edge >= value[0]);
    if (start < 0) return null;
    const end = value[1] === null ? binCount : bins.findIndex((edge) => edge >= value[1]!);
    return [start, end < 0 ? binCount : end];
  }, [live, value, bins, binCount]);

  const binIndexAt = (clientX: number): number => {
    const rect = barsRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || binCount === 0) return 0;
    return clamp(Math.floor(((clientX - rect.left) / rect.width) * binCount), 0, binCount - 1);
  };

  const commitBins = (startBin: number, endBin: number) => {
    if (!onChange || binCount === 0) return;
    const next: ChartRange = [bins[startBin], endBin >= binCount ? null : bins[endBin]];
    const same = value !== null && value[0] === next[0] && value[1] === next[1];
    onChange(same ? null : next);
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!onChange || binCount === 0 || event.button !== 0) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const start = binIndexAt(event.clientX);
    const initial: [number, number] = [start, start + 1];
    dragRef.current = { anchor: start, range: initial };
    setLive(initial);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const current = binIndexAt(event.clientX);
    const next: [number, number] = [
      Math.min(drag.anchor, current),
      Math.max(drag.anchor, current) + 1,
    ];
    drag.range = next;
    setLive(next);
  };

  const handlePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setLive(null);
    commitBins(drag.range[0], drag.range[1]);
  };

  const axisStops = useMemo(() => {
    if (binCount === 0) return [];
    const edges = [0, Math.round(binCount / 3), Math.round((2 * binCount) / 3), binCount];
    return [...new Set(edges)].map((index) => ({
      index,
      left: `${(index / binCount) * 100}%`,
      text: `${formatValue(bins[index])}${index === binCount ? unit : ""}`,
    }));
  }, [bins, binCount, formatValue, unit]);

  return (
    <div className={classNames("range-chart", className)}>
      <div
        ref={barsRef}
        className={classNames("range-chart__bars", Boolean(onChange) && "range-chart__bars--live")}
        style={{ height: `${height}px` }}
        role="group"
        aria-label={label}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        {counts.map((count, index) => {
          const rangeText = `${formatValue(bins[index])}${
            index === binCount - 1 ? "+" : `–${formatValue(bins[index + 1])}`
          }${unit}`;
          const tip = `${rangeText}: ${pluralFiles(count)}`;
          const inRange =
            activeIndices !== null && index >= activeIndices[0] && index < activeIndices[1];
          const outRange = activeIndices !== null && !inRange;
          const barHeight = count > 0 ? `${Math.max(4, (count / maxCount) * 100)}%` : "1px";

          const barNode = onChange ? (
            <button
              type="button"
              className={classNames(
                "range-chart__bar",
                inRange && "range-chart__bar--in",
                outRange && "range-chart__bar--out",
              )}
              aria-label={tip}
              aria-pressed={inRange}
              onClick={(event) => {
                // Pointer clicks already commit through pointerup; handle keyboard activation here.
                if (event.detail === 0) commitBins(index, index + 1);
              }}
            >
              <span className="range-chart__fill" style={{ height: barHeight }} />
            </button>
          ) : (
            <div
              className={classNames(
                "range-chart__bar",
                inRange && "range-chart__bar--in",
                outRange && "range-chart__bar--out",
              )}
            >
              <span className="range-chart__fill" style={{ height: barHeight }} />
            </div>
          );

          return (
            <Tooltip key={index} content={tip} placement="top">
              {barNode}
            </Tooltip>
          );
        })}
      </div>
      <div className="range-chart__axis" aria-hidden="true">
        {axisStops.map((stop) => (
          <span key={stop.index} style={{ left: stop.left }}>
            {stop.text}
          </span>
        ))}
      </div>
    </div>
  );
}
