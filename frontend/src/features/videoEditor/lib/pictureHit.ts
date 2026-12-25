import { layersAt, pictureTime, placement } from "./composition";
import type { TitleBox } from "./titleBox";
import type { Clip, Project } from "./timeline";

/** A point on the canvas as fractions of its width and height. */
export interface CanvasPoint {
  x: number;
  y: number;
}

/** ``point`` seen from the clip's own layer: 0..1 across and down it, however it is turned. */
export function pointInLayer(
  project: Project,
  clip: Clip,
  time: number,
  point: CanvasPoint,
): CanvasPoint {
  const place = placement(project, clip, time);
  const angle = (-place.rotation * Math.PI) / 180;
  const dx = point.x * project.width - place.centerX;
  const dy = point.y * project.height - place.centerY;
  return {
    x: (dx * Math.cos(angle) - dy * Math.sin(angle)) / place.width + 0.5,
    y: (dx * Math.sin(angle) + dy * Math.cos(angle)) / place.height + 0.5,
  };
}

/** The clip on top at ``point`` that can be edited; a title counts only where its text is. */
export function clipAtPoint(
  project: Project,
  time: number,
  point: CanvasPoint,
  boxOf: (clip: Clip) => TitleBox | null,
): Clip | null {
  const at = pictureTime(project, time);
  for (const { clip, track, alpha } of layersAt(project, at).reverse()) {
    if (track.locked || alpha <= 0) continue;
    const { x, y } = pointInLayer(project, clip, at, point);
    const box = clip.title ? boxOf(clip) : null;
    const { left, top, right, bottom } =
      clip.title && box
        ? {
            left: clip.title.x + box.left,
            right: clip.title.x + box.right,
            top: clip.title.y + box.top,
            bottom: clip.title.y + box.bottom,
          }
        : { left: 0, right: 1, top: 0, bottom: 1 };
    if (x >= left && x <= right && y >= top && y <= bottom) return clip;
  }
  return null;
}
