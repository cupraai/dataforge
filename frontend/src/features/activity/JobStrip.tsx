import { useCallback, useMemo } from "react";
import type { JobOutcomeMix } from "@/entities/operation/jobInsights";
import { Strip, type StripTick, type StripTone } from "@/shared/ui/Strip";

interface JobStripProps {
  mix: JobOutcomeMix;
  /** What is finished reads as progress while the job runs, and as success afterwards. */
  live: boolean;
  /** Active item progress (0..1), filled inside the next uncompleted segment while live. */
  activeProgress?: number | null;
  /** Accessible description of the active item progress, e.g. "Step 8 of 20". */
  valueText?: string;
  label: string;
}

/** One part per file in the color of its outcome: done, skipped, failed, then still to come. */
export function JobStrip({ mix, live, activeProgress, valueText, label }: JobStripProps) {
  const { done, skipped, failed, notRun } = mix;
  const total = done + skipped + failed + notRun;
  const reached = done + skipped + failed;
  const files = useMemo(() => Array.from({ length: total }, (_, index) => index), [total]);
  const tick = useCallback(
    (index: number): StripTick => {
      let tone: StripTone = "dim";
      if (index < done) tone = live ? "run" : "done";
      else if (index < done + skipped) tone = "ok";
      else if (index < done + skipped + failed) tone = "bad";
      if (live && index === reached && activeProgress != null && activeProgress > 0) {
        return { height: 1, tone, fill: activeProgress, fillTone: "run" };
      }
      return { height: 1, tone };
    },
    [activeProgress, done, failed, live, reached, skipped],
  );
  const valueNow =
    activeProgress != null && activeProgress > 0 && reached < total
      ? Math.min(total, Number((reached + activeProgress).toFixed(2)))
      : reached;

  const strip = (
    <Strip
      items={files}
      tick={tick}
      height={live ? 6 : 4}
      solid
      showTooltip={false}
      label={label}
    />
  );
  if (!live) return strip;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={valueNow}
      aria-valuetext={valueText}
    >
      {strip}
    </div>
  );
}
