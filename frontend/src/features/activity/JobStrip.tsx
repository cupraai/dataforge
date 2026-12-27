import { useCallback, useMemo } from "react";
import type { JobOutcomeMix } from "@/entities/operation/jobInsights";
import { Strip, type StripTick, type StripTone } from "@/shared/ui/Strip";

interface JobStripProps {
  mix: JobOutcomeMix;
  /** What is finished reads as progress while the job runs, and as success afterwards. */
  live: boolean;
  label: string;
}

/** One part per file in the color of its outcome: done, skipped, failed, then still to come. */
export function JobStrip({ mix, live, label }: JobStripProps) {
  const { done, skipped, failed, notRun } = mix;
  const total = done + skipped + failed + notRun;
  const files = useMemo(() => Array.from({ length: total }, (_, index) => index), [total]);
  const tick = useCallback(
    (index: number): StripTick => {
      let tone: StripTone = "dim";
      if (index < done) tone = live ? "run" : "done";
      else if (index < done + skipped) tone = "ok";
      else if (index < done + skipped + failed) tone = "bad";
      return { height: 1, tone };
    },
    [done, failed, live, skipped],
  );
  const reached = done + skipped + failed;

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
      aria-valuenow={reached}
    >
      {strip}
    </div>
  );
}
