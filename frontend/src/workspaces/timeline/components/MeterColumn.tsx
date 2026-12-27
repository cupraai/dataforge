import { useEffect, useRef, useState } from "react";
import { useEnginePlaying } from "@/features/videoEditor/hooks/usePlayhead";
import {
  HOLD_FALL_DB_PER_SECOND,
  meterAlarm,
  meterFraction,
  toDecibels,
  type MeterAlarm,
} from "@/features/videoEditor/lib/meter";
import type { PreviewEngine } from "@/features/videoEditor/lib/previewEngine";
import { VIDEO_PROJECT_TRUE_PEAK_CEILING_DB } from "@/shared/constants";
import { iconSliders } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { IconButton } from "@/shared/ui/IconButton";
import { Tooltip } from "@/shared/ui/Tooltip";

/** Left, then right. */
const CHANNELS = [0, 1] as const;
const SCALE_DB = [0, -6, -12, -24, -36] as const;

function formatDb(db: number): string {
  return Number.isFinite(db) ? `${db > 0 ? "+" : ""}${db.toFixed(1)}` : "-inf";
}

/** The mix's level beside the tracks: written to the DOM each frame, only the peak uses React. */
export function MeterColumn({
  engine,
  onOpenMix,
}: {
  engine: PreviewEngine;
  onOpenMix: () => void;
}) {
  const { playing } = useEnginePlaying(engine);
  const barsRef = useRef<(HTMLSpanElement | null)[]>([]);
  const [held, setHeld] = useState(-Infinity);
  const [alarm, setAlarm] = useState<MeterAlarm>(null);
  const heldRef = useRef(-Infinity);

  useEffect(() => {
    if (!playing) return;
    const bars = barsRef.current;
    let frame = 0;
    let last = performance.now();
    const tick = () => {
      const now = performance.now();
      const reading = engine.readMeter();
      const levels = reading ? [reading.left, reading.right].map(toDecibels) : [];
      levels.forEach((db, index) => {
        bars[index]?.style.setProperty("--level", String(meterFraction(db)));
      });
      const loudest = Math.max(-Infinity, ...levels);
      const fallen = heldRef.current - (HOLD_FALL_DB_PER_SECOND * (now - last)) / 1000;
      const next = Math.max(loudest, fallen);
      if (Math.abs(next - heldRef.current) >= 0.1 || !Number.isFinite(next)) {
        heldRef.current = next;
        setHeld(next);
      }
      const raised = meterAlarm(loudest);
      if (raised) setAlarm((current) => (current === "clip" ? current : raised));
      last = now;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      for (const bar of bars) bar?.style.setProperty("--level", "0");
    };
  }, [engine, playing]);

  const description =
    alarm === "clip"
      ? "Too loud: the preview mix clipped. Lower a track, or let the export limit it. Click to clear."
      : alarm === "hot"
        ? `The preview mix went above ${VIDEO_PROJECT_TRUE_PEAK_CEILING_DB} dB, where the export's limiter holds it. Click to clear.`
        : "The preview mix's peak in dB. Click to clear.";
  return (
    <div className="video-editor__meters">
      <Tooltip content={description} placement="left">
        <button
          type="button"
          className={classNames("video-editor__peak", alarm && `video-editor__peak--${alarm}`)}
          aria-label={`Mix level: peak ${formatDb(held)} dB${alarm === "clip" ? ", clipped" : ""}`}
          onClick={() => {
            setAlarm(null);
            heldRef.current = -Infinity;
            setHeld(-Infinity);
          }}
        >
          {alarm === "clip" ? "Clip" : Number.isFinite(held) ? formatDb(held) : "–"}
        </button>
      </Tooltip>
      <div className="video-editor__meter" aria-hidden="true">
        {CHANNELS.map((channel) => (
          <span
            key={channel}
            ref={(bar) => {
              barsRef.current[channel] = bar;
            }}
            className="video-editor__meter-bar"
          />
        ))}
        <ol className="video-editor__meter-scale">
          {SCALE_DB.map((db) => (
            <li key={db} style={{ top: `${(1 - meterFraction(db)) * 100}%` }}>
              {-db}
            </li>
          ))}
        </ol>
      </div>
      <IconButton
        icon={iconSliders}
        label="Mix"
        tooltip="Levels of the tracks and the mix"
        tooltipPlacement="left"
        size="sm"
        variant="ghost"
        onClick={onOpenMix}
      />
    </div>
  );
}
