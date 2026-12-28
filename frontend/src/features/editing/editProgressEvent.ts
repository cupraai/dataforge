import type { ServerEvent } from "@/shared/types";

export type EditProgressEventKind = "video_edit" | "audio_edit";

/**
 * Extracts normalized render progress (`0..1`, or `null` when length is unknown) from a
 * `run_progress` edit SSE event targeting `path`, or `undefined` when it belongs elsewhere.
 */
export function editProgressFromEvent(
  event: ServerEvent,
  operation: EditProgressEventKind,
  path: string,
): number | null | undefined {
  if (event.type !== "run_progress" || event.kind !== "edit") return undefined;
  if (event.operation !== operation || event.target !== path) return undefined;
  if (typeof event.progress === "number" && Number.isFinite(event.progress)) {
    return Math.min(1, Math.max(0, event.progress));
  }
  return event.duration && event.duration > 0 && event.seconds != null
    ? Math.min(1, Math.max(0, event.seconds / event.duration))
    : null;
}
