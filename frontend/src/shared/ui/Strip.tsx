import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { useElementWidth } from "@/shared/hooks/useElementWidth";
import { classNames } from "@/shared/lib/classNames";

export type StripTone = "ok" | "dim" | "none" | "attn" | "cand" | "run" | "done" | "bad" | "ink";

export interface StripTick {
  /** Normalized height from 0 to 1. */
  height: number;
  tone: StripTone;
  /** Optional partial left-to-right fill (0..1) inside a solid tick, painted in `fillTone`. */
  fill?: number;
  fillTone?: StripTone;
  /** Hover title (e.g. file name). */
  name?: string;
  /** Hover detail line (e.g. caption length or job outcome). */
  detail?: string;
  /** Optional thumbnail URL shown in the hover preview card. */
  thumbnailUrl?: string;
}

interface StripProps<T> {
  items: readonly T[];
  /** Maps each item to its tick height, semantic tone, and optional hover preview metadata. */
  tick: (item: T, index: number) => StripTick;
  /** Start and exclusive end of what is in view; unmarked while that is everything. */
  windowRange?: readonly [number, number];
  /** Index of the currently focused or inspected item. */
  activeIndex?: number | null;
  /** Called when the user clicks, drags, or steps with arrow/page keys to seek to an index. */
  onSeek?: (index: number) => void;
  /** Canvas height in CSS pixels (default 26). */
  height?: number;
  /** Fills ticks to full height (used for job progress and review queues). */
  solid?: boolean;
  /** Enables the hover preview card when pointing at ticks (default true). */
  showTooltip?: boolean;
  /** Accessible name for the strip. */
  label: string;
  className?: string;
}

const TONE_TOKEN: Record<StripTone, string> = {
  ok: "--tick",
  dim: "--tick-dim",
  none: "--tick-dim",
  attn: "--attn",
  cand: "--accent",
  run: "--accent",
  done: "--ok",
  bad: "--bad",
  ink: "--text",
};

const TONE_PRIORITY: Record<StripTone, number> = {
  dim: 0,
  none: 1,
  ok: 2,
  ink: 2,
  done: 3,
  cand: 4,
  run: 5,
  attn: 6,
  bad: 7,
};

const TIP_WIDTH_PX = 160;
/** Ticks never stand further apart, so a few files stay a short row instead of spreading out. */
const MAX_PITCH_PX = 16;

interface HoverState {
  left: number;
  x: number;
  name?: string;
  detail?: string;
  thumbnailUrl?: string;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function readTheme(): string {
  return document.documentElement.dataset.theme ?? "dark";
}

/**
 * One-canvas folder minimap, job preview, progress bar, and review queue strip. Redraws only when
 * items, tick mapper, width, height, or theme change — never on scroll.
 */
export function Strip<T>({
  items,
  tick,
  windowRange,
  activeIndex,
  onSeek,
  height = 26,
  solid = false,
  showTooltip = true,
  label,
  className,
}: StripProps<T>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const draggingRef = useRef(false);
  const width = useElementWidth(containerRef);
  const [theme, setTheme] = useState(readTheme);
  const [hover, setHover] = useState<HoverState | null>(null);

  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(readTheme()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || width <= 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const context = canvas.getContext("2d");
    if (!context) return;

    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);

    const count = items.length;
    if (count === 0) return;

    const bins = Math.max(1, Math.min(count, Math.floor(width / 3)));
    const slot = width / bins;
    const tickWidth = solid
      ? Math.max(1.5, slot - (slot > 5 ? 2 : 0.8))
      : clamp(slot * 0.56, 1.5, 8);
    const base = solid ? height : height - 1;
    const style = getComputedStyle(document.documentElement);
    const colorCache: Partial<Record<StripTone, string>> = {};

    const resolveColor = (tone: StripTone) => {
      colorCache[tone] ??= style.getPropertyValue(TONE_TOKEN[tone]).trim() || "currentColor";
      return colorCache[tone];
    };

    const traceTick = (x: number, y: number, w: number, h: number, radius: number) => {
      context.beginPath();
      if (typeof context.roundRect === "function") {
        context.roundRect(x, y, w, h, radius);
      } else {
        context.rect(x, y, w, h);
      }
    };

    for (let bin = 0; bin < bins; bin += 1) {
      const start = Math.floor((bin * count) / bins);
      const end = Math.max(start + 1, Math.floor(((bin + 1) * count) / bins));
      let heightSum = 0;
      let fillSum = 0;
      let fillTone: StripTone | null = null;
      let bestTone: StripTone = "dim";
      let bestRank = -1;
      for (let i = start; i < end; i += 1) {
        const entry = tick(items[i], i);
        heightSum += clamp(entry.height, 0, 1);
        if (solid && entry.fill !== undefined && entry.fill > 0) {
          fillSum += clamp(entry.fill, 0, 1);
          fillTone = entry.fillTone ?? "run";
        }
        if (TONE_PRIORITY[entry.tone] > bestRank) {
          bestRank = TONE_PRIORITY[entry.tone];
          bestTone = entry.tone;
        }
      }
      const span = end - start;
      const avgHeight = heightSum / span;
      const x = bin * slot + (slot - tickWidth) / 2;
      const barHeight = solid ? height : avgHeight > 0 ? Math.max(3, avgHeight * (height - 3)) : 2;
      const y = base - barHeight;
      const radius = Math.min(1.5, tickWidth / 2);

      context.fillStyle = resolveColor(bestTone);
      traceTick(x, y, tickWidth, barHeight, radius);
      context.fill();

      if (solid && fillTone !== null && fillSum > 0 && bestTone === "dim") {
        const fraction = clamp(fillSum / span, 0, 1);
        const minVisible = Math.min(barHeight, tickWidth);
        const fillWidth = Math.min(tickWidth, Math.max(minVisible, tickWidth * fraction));
        context.save();
        traceTick(x, y, tickWidth, barHeight, radius);
        context.clip();
        context.fillStyle = resolveColor(fillTone);
        context.fillRect(x, y, fillWidth, barHeight);
        context.restore();
      }
    }
  }, [items, tick, width, height, solid, theme]);

  const count = items.length;
  const seekable = Boolean(onSeek && count > 0);
  const safeCount = count || 1;
  const from = windowRange ? clamp(windowRange[0], 0, count) : 0;
  const to = windowRange ? clamp(windowRange[1], from, count) : 0;

  const indexFromClientX = (clientX: number): number => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || count === 0) return 0;
    return clamp(Math.floor(((clientX - rect.left) / rect.width) * count), 0, count - 1);
  };

  const updateHover = (clientX: number) => {
    if (!showTooltip || count === 0) return;
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const idx = indexFromClientX(clientX);
    const info = tick(items[idx], idx);
    if (!info.name && !info.detail && !info.thumbnailUrl) {
      setHover(null);
      return;
    }
    const x = clamp(clientX - rect.left, 0, rect.width);
    const left = clamp(x - TIP_WIDTH_PX / 2, 0, Math.max(0, rect.width - TIP_WIDTH_PX));
    setHover({ left, x, name: info.name, detail: info.detail, thumbnailUrl: info.thumbnailUrl });
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!seekable || !onSeek || event.button !== 0) return;
    draggingRef.current = true;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    onSeek(indexFromClientX(event.clientX));
    updateHover(event.clientX);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (draggingRef.current && seekable && onSeek) {
      onSeek(indexFromClientX(event.clientX));
    }
    updateHover(event.clientX);
  };

  const handlePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!seekable || !onSeek) return;
    const step = Math.max(1, Math.round(count / 40));
    const current = activeIndex ?? from;
    let next: number | null = null;
    if (event.key === "ArrowRight") next = current + step;
    else if (event.key === "ArrowLeft") next = current - step;
    else if (event.key === "PageDown") next = current + step * 20;
    else if (event.key === "PageUp") next = current - step * 20;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = count - 1;
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    onSeek(clamp(next, 0, count - 1));
  };

  const size = {
    height: `${height}px`,
    maxWidth: count > 0 && !solid ? `${count * MAX_PITCH_PX}px` : undefined,
  };
  const currentValue = Math.min((activeIndex ?? from) + 1, safeCount);
  const content = (
    <>
      {to > from && to - from < count && (
        <span
          className="strip__window"
          aria-hidden="true"
          style={{
            left: `${(from / safeCount) * 100}%`,
            width: `${Math.max(0.6, ((to - from) / safeCount) * 100)}%`,
          }}
        />
      )}
      {activeIndex != null && activeIndex >= 0 && activeIndex < count && (
        <span
          className="strip__marker"
          aria-hidden="true"
          style={{ left: `${((activeIndex + 0.5) / safeCount) * 100}%` }}
        />
      )}
      <canvas ref={canvasRef} className="strip__canvas" style={{ height: `${height}px` }} />
      {seekable && hover && (
        <span className="strip__hair" aria-hidden="true" style={{ left: `${hover.x}px` }} />
      )}
      {showTooltip && hover && (
        <div className="strip__tip" style={{ left: `${hover.left}px` }} aria-hidden="true">
          {hover.thumbnailUrl && <img className="strip__tip-img" src={hover.thumbnailUrl} alt="" />}
          {hover.name && <span className="strip__tip-name">{hover.name}</span>}
          {hover.detail && <span className="strip__tip-detail">{hover.detail}</span>}
        </div>
      )}
    </>
  );

  if (seekable) {
    return (
      <div
        ref={containerRef}
        className={classNames("strip strip--interactive", className)}
        style={size}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={1}
        aria-valuemax={safeCount}
        aria-valuenow={currentValue}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={() => setHover(null)}
        onKeyDown={handleKeyDown}
      >
        {content}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={classNames("strip", count === 0 && "strip--empty", className)}
      style={size}
      role="img"
      aria-label={label}
      onPointerMove={handlePointerMove}
      onPointerLeave={() => setHover(null)}
    >
      {content}
    </div>
  );
}
