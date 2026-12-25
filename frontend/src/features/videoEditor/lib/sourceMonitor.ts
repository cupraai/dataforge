/** What the monitor shows: the timeline, or one file on its own. */
export type MonitorMode = "timeline" | "source";

/** The part of a file to use; no end means up to the file's own. */
export interface SourceRange {
  start: number;
  end: number | null;
}

export const WHOLE_SOURCE: SourceRange = { start: 0, end: null };

/** What the editor's keys do to a file while the monitor shows it. */
export interface SourceTransport {
  toggle: () => void;
  step: (frames: number) => void;
  seekToEdge: (edge: "start" | "end") => void;
  markIn: () => void;
  markOut: () => void;
}
