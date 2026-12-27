import type { TimeRange } from "./timeline";

/**
 * The stretch of time the timeline shows. It changes with every scrolled pixel, so it is kept
 * outside React and only the strip under the monitor follows it.
 */
export interface TimelineViewStore {
  get: () => TimeRange;
  set: (span: TimeRange) => void;
  subscribe: (listener: () => void) => () => void;
}

/** Smaller changes than this many seconds would not move the strip's frame by a pixel. */
const SAME_VIEW_SECONDS = 0.01;

export function createTimelineView(): TimelineViewStore {
  let span: TimeRange = { start: 0, end: 0 };
  const listeners = new Set<() => void>();
  return {
    get: () => span,
    set: (next) => {
      const same =
        Math.abs(next.start - span.start) < SAME_VIEW_SECONDS &&
        Math.abs(next.end - span.end) < SAME_VIEW_SECONDS;
      if (same) return;
      span = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
