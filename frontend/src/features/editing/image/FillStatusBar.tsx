import { useEffect, useState } from "react";
import { formatDuration, stepRemainingSeconds, stepShare } from "@/entities/operation/jobs";
import {
  FILL_NEEDS_PAINT,
  type FillProgress,
  type ImageFillControls,
} from "@/features/editing/image/useImageFill";
import { useChanged } from "@/shared/hooks/useChanged";
import {
  iconCircleAlert,
  iconCircleCheck,
  iconLoader2,
  iconTriangleAlert,
  type AppIcon,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatClockDuration, formatCount } from "@/shared/lib/format";
import { Icon } from "@/shared/ui/Icon";
import { ProgressBar } from "@/shared/ui/ProgressBar";

interface FillStatus {
  icon: AppIcon;
  tone: "info" | "busy" | "warning" | "error" | "done";
  message: string;
}

const PROGRESS_LABELS: Partial<Record<FillProgress, string>> = {
  starting: "Preparing the selection...",
  waiting: "Waiting for another ComfyUI job...",
  queued: "Queued in ComfyUI...",
  running: "Generating...",
};

/** Progress, failure, stale warning, or ComfyUI blocker; idle steps live in the numbered guide. */
function fillStatus(fill: ImageFillControls): FillStatus | null {
  if (fill.progress === "running" && fill.step != null && fill.steps != null && fill.steps > 0) {
    const message =
      fill.step >= fill.steps
        ? "Finishing..."
        : `Step ${formatCount(fill.step)} of ${formatCount(fill.steps)}`;
    return { icon: iconLoader2, tone: "busy", message };
  }
  const progress = PROGRESS_LABELS[fill.progress];
  if (progress) return { icon: iconLoader2, tone: "busy", message: progress };
  if (fill.error) return { icon: iconCircleAlert, tone: "error", message: fill.error };
  if (fill.candidate) {
    return fill.candidateStale
      ? {
          icon: iconTriangleAlert,
          tone: "warning",
          message:
            "The kept fills changed since this was generated. Discard it and generate again.",
        }
      : {
          icon: iconCircleCheck,
          tone: "done",
          message: "Keep the fill or discard it. Hold the picture to see it before.",
        };
  }
  if (fill.presetsError) {
    return {
      icon: iconTriangleAlert,
      tone: "warning",
      message: `Could not check ComfyUI: ${fill.presetsError}`,
    };
  }
  if (fill.generateBlocker && fill.generateBlocker !== FILL_NEEDS_PAINT) {
    return { icon: iconTriangleAlert, tone: "warning", message: fill.generateBlocker };
  }
  return null;
}

/** Whole seconds elapsed and wall-clock time since `running` last turned on. */
function useBusyClock(running: boolean): { elapsed: number; nowMs: number } {
  const [clock, setClock] = useState(() => ({ elapsed: 0, nowMs: Date.now() }));
  if (useChanged(running)) setClock((current) => ({ ...current, elapsed: 0 }));
  useEffect(() => {
    if (!running) return;
    const started = Date.now();
    // oxlint-disable-next-line react-hooks/set-state-in-effect -- aligns nowMs when a run starts
    setClock({ elapsed: 0, nowMs: started });
    const timer = window.setInterval(() => {
      const nowMs = Date.now();
      setClock({ elapsed: Math.floor((nowMs - started) / 1000), nowMs });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  return clock;
}

/** Inline notice inside the Generative fill panel for active generation, errors, or blockers. */
export function FillStatusBar({ fill }: { fill: ImageFillControls }) {
  const status = fillStatus(fill);
  const busy = status?.tone === "busy";
  const { elapsed, nowMs } = useBusyClock(Boolean(busy));

  if (!status) return null;

  const stepState = {
    step: fill.step,
    steps: fill.steps,
    seconds_per_step: fill.secondsPerStep,
    step_updated_at: fill.stepUpdatedAt,
    step_remaining_seconds: fill.stepRemainingSeconds,
  };
  const share = busy && fill.progress === "running" ? stepShare(stepState) : null;
  const sampling = share !== null && fill.step! < fill.steps!;
  const remaining = sampling ? stepRemainingSeconds(stepState, nowMs) : null;
  const timeText =
    remaining !== null
      ? `~${formatDuration(Math.max(1, remaining))} left`
      : busy && elapsed > 0
        ? formatClockDuration(elapsed)
        : null;

  return (
    <div
      className={classNames("editor-fill-notice", `editor-fill-notice--${status.tone}`)}
      role="status"
    >
      <Icon icon={status.icon} spin={busy} className="editor-fill-notice__icon" />
      <span className="editor-fill-notice__body">{status.message}</span>
      {timeText && (
        <span className="editor-fill-notice__elapsed" aria-hidden="true">
          {timeText}
        </span>
      )}
      {share !== null && (
        <ProgressBar
          value={share * 100}
          label="Generative fill progress"
          className="editor-fill-notice__progress"
        />
      )}
    </div>
  );
}
