import type { ServerEvent } from "@/shared/types";

export type EditProgressEventKind = "video_edit" | "audio_edit";

/**
 * Extracts normalized render progress (`0..1`, or `null` when length is unknown) from an SSE
 * event targeting `path`, or `undefined` when the event belongs to a different run.
 * Isolated here so switching `video_edit` / `audio_edit` to `run_progress` in T3.9 is surgical.
 */
export function editProgressFromEvent(
  event: ServerEvent,
  kind: EditProgressEventKind,
  path: string,
): number | null | undefined {
  if (event.type !== kind || event.path !== path) return undefined;
  return event.duration && event.duration > 0
    ? Math.min(1, Math.max(0, event.seconds / event.duration))
    : null;
}
