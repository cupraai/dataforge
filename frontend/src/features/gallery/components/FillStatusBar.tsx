import { useEffect, useState } from "react";
import {
  FILL_NEEDS_PAINT,
  type FillProgress,
  type ImageFillControls,
} from "@/features/gallery/hooks/useImageFill";
import { useChanged } from "@/shared/hooks/useChanged";
import {
  iconCircleAlert,
  iconCircleCheck,
  iconLoader2,
  iconTriangleAlert,
  type AppIcon,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatDurationSeconds } from "@/shared/lib/format";
import { Icon } from "@/shared/ui/Icon";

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

/** Whole seconds since `running` last turned on. */
function useElapsedSeconds(running: boolean): number {
  const [elapsed, setElapsed] = useState(0);
  if (useChanged(running)) setElapsed(0);
  useEffect(() => {
    if (!running) return;
    const started = Date.now();
    const timer = window.setInterval(
      () => setElapsed(Math.floor((Date.now() - started) / 1000)),
      1000,
    );
    return () => window.clearInterval(timer);
  }, [running]);
  return elapsed;
}

/** Inline notice inside the Generative fill panel for active generation, errors, or blockers. */
export function FillStatusBar({ fill }: { fill: ImageFillControls }) {
  const status = fillStatus(fill);
  const busy = status?.tone === "busy";
  const elapsed = useElapsedSeconds(Boolean(busy));

  if (!status) return null;

  return (
    <div
      className={classNames("editor-fill-notice", `editor-fill-notice--${status.tone}`)}
      role="status"
    >
      <Icon icon={status.icon} spin={busy} className="editor-fill-notice__icon" />
      <span className="editor-fill-notice__body">{status.message}</span>
      {busy && elapsed > 0 && (
        <span className="editor-fill-notice__elapsed" aria-hidden="true">
          {formatDurationSeconds(elapsed)}
        </span>
      )}
    </div>
  );
}
