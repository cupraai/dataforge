import type { Size } from "@/shared/geometry/crop";
import { clamp } from "@/shared/geometry/editSpec";

/**
 * Zoom and pan as one screen-space transform; the viewer and the editor share it.
 * Offsets are CSS pixels of the picture's centre from where it sits unzoomed, and every point is
 * relative to that unzoomed centre.
 */

export interface StageView {
  scale: number;
  x: number;
  y: number;
}

export const UNZOOMED: StageView = { scale: 1, x: 0, y: 0 };

/** Relative to the fitted picture; enough for 100% on all but huge images. */
export const MAX_STAGE_ZOOM = 16;

/** One key press: two make the picture twice as big. */
export const ZOOM_KEY_STEP = Math.SQRT2;

/** One wheel notch (100 px of delta) zooms by this factor. */
const ZOOM_PER_NOTCH = 1.2;
const PIXELS_PER_NOTCH = 100;
/** `deltaMode` 1 counts lines; Firefox sends those for a mouse wheel. */
const PIXELS_PER_LINE = 16;

/** The middle button, as `PointerEvent.button` numbers it. */
export const MIDDLE_BUTTON = 1;

/** CSS pixels per client pixel; they differ under an emulated or scaled viewport. */
export function cssPixelRatio(
  element: HTMLElement,
  rect = element.getBoundingClientRect(),
): number {
  return element.offsetWidth > 0 && rect.width > 0 ? element.offsetWidth / rect.width : 1;
}

/** A scale this close to 1 is the fitted view. */
const FIT_EPSILON = 1e-3;

/** The unzoomed picture inside the box that clips it, both in CSS pixels from its top-left. */
export interface ZoomBounds {
  viewport: Size;
  content: { x: number; y: number; width: number; height: number };
}

/** A picture filling its box, as the editor's canvas does. */
export function centeredBounds(frame: Size): ZoomBounds {
  return { viewport: frame, content: { x: 0, y: 0, ...frame } };
}

function asBounds(area: Size | ZoomBounds): ZoomBounds {
  return "viewport" in area ? area : centeredBounds(area);
}

export function wheelPixels(event: Pick<WheelEvent, "deltaY" | "deltaX" | "deltaMode">): number {
  // Shift turns a vertical wheel horizontal in some browsers; either axis zooms.
  const delta = event.deltaY || event.deltaX;
  return event.deltaMode === 1 ? delta * PIXELS_PER_LINE : delta;
}

export function wheelZoomFactor(pixels: number): number {
  return ZOOM_PER_NOTCH ** (-pixels / PIXELS_PER_NOTCH);
}

/** One axis: a picture bigger than the box keeps covering it, a smaller one sits centred. */
function clampAxis(offset: number, scaled: number, viewport: number, centre: number): number {
  if (scaled <= viewport) return viewport / 2 - centre;
  return clamp(offset, viewport - centre - scaled / 2, scaled / 2 - centre);
}

function clamped(view: StageView, area: Size | ZoomBounds): StageView {
  if (view.scale <= 1 + FIT_EPSILON) return UNZOOMED;
  const { viewport, content } = asBounds(area);
  return {
    scale: view.scale,
    x: clampAxis(view.x, view.scale * content.width, viewport.width, content.x + content.width / 2),
    y: clampAxis(
      view.y,
      view.scale * content.height,
      viewport.height,
      content.y + content.height / 2,
    ),
  };
}

/** Zoom by `factor` keeping the picture point under `point` where it is. */
export function zoomAt(
  view: StageView,
  factor: number,
  point: { x: number; y: number },
  area: Size | ZoomBounds,
): StageView {
  const scale = clamp(view.scale * factor, 1, MAX_STAGE_ZOOM);
  const ratio = scale / view.scale;
  return clamped(
    {
      scale,
      x: point.x - ratio * (point.x - view.x),
      y: point.y - ratio * (point.y - view.y),
    },
    area,
  );
}

/** Zoom to an absolute `scale` about `point`. */
export function zoomToScale(
  view: StageView,
  scale: number,
  point: { x: number; y: number },
  area: Size | ZoomBounds,
): StageView {
  return zoomAt(view, scale / view.scale, point, area);
}

export function panBy(view: StageView, dx: number, dy: number, area: Size | ZoomBounds): StageView {
  return clamped({ ...view, x: view.x + dx, y: view.y + dy }, area);
}

/** The zoom as a percentage of the picture's own pixels; `actual` is the scale that shows them. */
export function zoomPercent(scale: number, actual: number | null): number {
  return Math.round((scale / (actual ?? 1)) * 100);
}
