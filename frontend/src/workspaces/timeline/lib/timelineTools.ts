/** What a press on the lanes does. */
export type TimelineTool = "select" | "blade" | "range";

/** What dragging a clip's edge does: `trim` the clip, `ripple` the rest along, `roll` the cut. */
export type EdgeMode = "trim" | "ripple" | "roll";

export const MIN_PX_PER_SECOND = 2;
export const MAX_PX_PER_SECOND = 600;
export const ZOOM_STEP = 1.5;

export function clampZoom(pxPerSecond: number): number {
  return Math.min(MAX_PX_PER_SECOND, Math.max(MIN_PX_PER_SECOND, pxPerSecond));
}
