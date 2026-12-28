/** Small enough to frame tightly, large enough that the rect stays grabbable. */
export const MIN_CROP_FRACTION = 0.05;

/** A blur region covers a face, not a composition, so it may go far smaller than a crop. */
export const MIN_MASK_FRACTION = 0.01;
export const CROP_NUDGE_FRACTION = 0.01;
export const CROP_NUDGE_MULTIPLIER = 5;
/** How long the size readout stays up after a keyboard nudge, which has no release to end on. */
export const CROP_READOUT_LINGER_MS = 800;

const IDENTITY_EPSILON = 1e-9;

/** How far a rectangle may sit from a listed shape and still count as that shape. */
const ASPECT_TOLERANCE = 0.005;

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface CropAspect {
  id: string;
  label: string;
  /** Fixed width/height, `"source"` for the media's own shape, `null` for no lock. */
  ratio: number | "source" | null;
}

export const ORIGINAL_ASPECT_ID = "original";

export const CROP_ASPECTS: readonly CropAspect[] = [
  { id: ORIGINAL_ASPECT_ID, label: "Original", ratio: "source" },
  { id: "free", label: "Free", ratio: null },
  { id: "1:1", label: "1:1", ratio: 1 },
  { id: "4:3", label: "4:3", ratio: 4 / 3 },
  { id: "3:4", label: "3:4", ratio: 3 / 4 },
  { id: "3:2", label: "3:2", ratio: 3 / 2 },
  { id: "2:3", label: "2:3", ratio: 2 / 3 },
  { id: "16:9", label: "16:9", ratio: 16 / 9 },
  { id: "9:16", label: "9:16", ratio: 9 / 16 },
];

export const IDENTITY_CROP: CropRect = { x: 0, y: 0, width: 1, height: 1 };

export type CropHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

export const CROP_HANDLES: readonly CropHandle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

export const CROP_HANDLE_NAMES: Record<CropHandle, string> = {
  nw: "top-left corner",
  n: "top edge",
  ne: "top-right corner",
  e: "right edge",
  se: "bottom-right corner",
  s: "bottom edge",
  sw: "bottom-left corner",
  w: "left edge",
};

const CORNER_HANDLES = new Set<CropHandle>(["nw", "ne", "se", "sw"]);

export function isCornerHandle(handle: CropHandle): boolean {
  return CORNER_HANDLES.has(handle);
}

export type RotationDegrees = 0 | 90 | 180 | 270;

/** Preview turn relative to the crop frame. Only the image editor sets it; video is upright. */
export interface Orientation {
  rotate: RotationDegrees;
  mirrorH: boolean;
  mirrorV: boolean;
}

export const UPRIGHT: Orientation = { rotate: 0, mirrorH: false, mirrorV: false };

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

export function isIdentityCrop(crop: CropRect): boolean {
  return (
    Math.abs(crop.x) < IDENTITY_EPSILON &&
    Math.abs(crop.y) < IDENTITY_EPSILON &&
    Math.abs(crop.width - 1) < IDENTITY_EPSILON &&
    Math.abs(crop.height - 1) < IDENTITY_EPSILON
  );
}

export function clampCrop(rect: CropRect, min: number = MIN_CROP_FRACTION): CropRect {
  const width = clamp(rect.width, min, 1);
  const height = clamp(rect.height, min, 1);
  return {
    width,
    height,
    x: clamp(rect.x, 0, 1 - width),
    y: clamp(rect.y, 0, 1 - height),
  };
}

export function moveCrop(
  rect: CropRect,
  dx: number,
  dy: number,
  min: number = MIN_CROP_FRACTION,
): CropRect {
  return clampCrop({ ...rect, x: rect.x + dx, y: rect.y + dy }, min);
}

export function resizeCrop(
  rect: CropRect,
  handle: CropHandle,
  dx: number,
  dy: number,
  ratio: number | null = null,
  min: number = MIN_CROP_FRACTION,
): CropRect {
  let { x, y, width, height } = rect;

  if (handle.includes("w")) {
    const shift = clamp(dx, -x, width - min);
    x += shift;
    width -= shift;
  }
  if (handle.includes("e")) {
    width = clamp(width + dx, min, 1 - x);
  }
  if (handle.includes("n")) {
    const shift = clamp(dy, -y, height - min);
    y += shift;
    height -= shift;
  }
  if (handle.includes("s")) {
    height = clamp(height + dy, min, 1 - y);
  }

  if (ratio === null) {
    return clampCrop({ x, y, width, height }, min);
  }

  // Aspect is in source pixels; this rect is fractions, so divide by the frame aspect first.
  height = clamp(width / ratio, min, 1);
  width = clamp(height * ratio, min, 1);

  if (handle.includes("n")) {
    y = rect.y + rect.height - height;
  }
  if (handle.includes("w")) {
    x = rect.x + rect.width - width;
  }

  return clampCrop({ x, y, width, height }, min);
}

/**
 * Stored-pixel width/height lock for an aspect id, or null when unlocked or unsized. A quarter
 * turn swaps visible axes, so named presets invert in source space while Original keeps the frame.
 */
export function cropAspectRatio(
  aspectId: string,
  source: Size,
  quarterTurn = false,
): number | null {
  const ratio = CROP_ASPECTS.find((aspect) => aspect.id === aspectId)?.ratio ?? null;
  if (ratio !== "source") {
    if (ratio === null) return null;
    return quarterTurn ? 1 / ratio : ratio;
  }
  const own = source.width / source.height;
  return Number.isFinite(own) && own > 0 ? own : null;
}

/**
 * Restores the aspect lock from a stored spec so the first drag cannot break the ratio. An
 * uncropped frame is the source's own shape, so it locks to Original, the editor's default.
 */
export function aspectIdForCrop(crop: CropRect, source: Size, quarterTurn = false): string {
  const width = source.width * crop.width;
  const height = source.height * crop.height;
  if (isIdentityCrop(crop)) return ORIGINAL_ASPECT_ID;
  if (!(width > 0) || !(height > 0)) return "free";

  const ratio = quarterTurn ? height / width : width / height;
  const near = (candidate: number | null) =>
    candidate !== null && Math.abs(candidate - ratio) <= ASPECT_TOLERANCE * ratio;
  // Named presets win, so a 16:9 crop of a 16:9 source still reads as 16:9.
  const match = CROP_ASPECTS.find(
    (aspect) => typeof aspect.ratio === "number" && near(aspect.ratio),
  );
  if (match) return match.id;
  const own = quarterTurn ? source.height / source.width : source.width / source.height;
  return near(Number.isFinite(own) && own > 0 ? own : null) ? ORIGINAL_ASPECT_ID : "free";
}

export function cropForAspect(ratio: number): CropRect {
  const width = Math.min(1, ratio);
  const height = Math.min(1, 1 / ratio);
  return clampCrop({ x: (1 - width) / 2, y: (1 - height) / 2, width, height });
}

/** The box the frame paints inside an `object-fit: contain` element; outside it is letterboxing. */
export function containedBox(
  boxWidth: number,
  boxHeight: number,
  mediaWidth: number,
  mediaHeight: number,
): { left: number; top: number; width: number; height: number } {
  if (boxWidth <= 0 || boxHeight <= 0 || mediaWidth <= 0 || mediaHeight <= 0) {
    return { left: 0, top: 0, width: 0, height: 0 };
  }

  const scale = Math.min(boxWidth / mediaWidth, boxHeight / mediaHeight);
  const width = mediaWidth * scale;
  const height = mediaHeight * scale;
  return { left: (boxWidth - width) / 2, top: (boxHeight - height) / 2, width, height };
}

/** Inverse of the preview's rotate-then-flip; y points down, so it is `(x, y) -> (-y, x)`. */
export function screenDeltaToSource(
  dx: number,
  dy: number,
  orientation: Orientation,
): { dx: number; dy: number } {
  let x = dx;
  let y = dy;

  if (orientation.rotate === 90) {
    [x, y] = [y, -x];
  } else if (orientation.rotate === 180) {
    [x, y] = [-x, -y];
  } else if (orientation.rotate === 270) {
    [x, y] = [-y, x];
  }

  if (orientation.mirrorH) x = -x;
  if (orientation.mirrorV) y = -y;

  return { dx: x, dy: y };
}

/** Screen-aligns a readout and pins it to an on-screen top anchor of the rect. */
export function readoutTransform(
  orientation: Orientation,
  rectWidth: number,
  rectHeight: number,
  anchor: "top-left" | "top-center" | "top-right" = "top-left",
): string {
  const flipX = orientation.mirrorH ? -1 : 1;
  const flipY = orientation.mirrorV ? -1 : 1;
  const turned = orientation.rotate === 90 || orientation.rotate === 270;
  const halfWidth = (turned ? rectHeight : rectWidth) / 2;
  const halfHeight = (turned ? rectWidth : rectHeight) / 2;
  const x = anchor === "top-center" ? 0 : anchor === "top-right" ? halfWidth : -halfWidth;

  // The host turns before it mirrors, so undoing it has to mirror before it turns back.
  return (
    `scaleX(${flipX}) scaleY(${flipY}) rotate(${-orientation.rotate}deg)` +
    ` translate(${x}px, ${-halfHeight}px)`
  );
}

/**
 * The crop's size in source pixels as the picture is shown: a quarter turn swaps the sides. Video
 * passes `evenTrunc`, as its encoder sizes the frame.
 */
export function cropPixelSize(
  crop: CropRect,
  source: Size,
  quarterTurn = false,
  round: (value: number) => number = Math.round,
): Size {
  const width = round(crop.width * source.width);
  const height = round(crop.height * source.height);
  return quarterTurn ? { width: height, height: width } : { width, height };
}

/** Over a typed side, so a truncating size (video's) reads back what was typed. */
const TYPED_SIDE_MARGIN_PX = 1e-6;

/**
 * Sets one shown side of the crop to `pixels`, about its centre and within the frame. A locked
 * `ratio` (stored width over height, as `cropAspectRatio` gives it) moves the other side too,
 * shrinking both when the pair would not fit.
 */
export function cropWithPixelSide(
  crop: CropRect,
  source: Size,
  side: "width" | "height",
  pixels: number,
  quarterTurn = false,
  ratio: number | null = null,
): CropRect {
  if (!(source.width > 0 && source.height > 0) || !Number.isFinite(pixels)) return crop;
  // The side as stored: a quarter turn shows the source's height as the width.
  const storedWidth = (side === "width") !== quarterTurn;
  const typed = pixels + TYPED_SIDE_MARGIN_PX;
  let width = storedWidth ? typed : crop.width * source.width;
  let height = storedWidth ? crop.height * source.height : typed;
  if (ratio !== null && ratio > 0) {
    if (storedWidth) height = width / ratio;
    else width = height * ratio;
    const fit = Math.min(1, source.width / width, source.height / height);
    width *= fit;
    height *= fit;
  }
  const fraction = { width: width / source.width, height: height / source.height };
  return clampCrop({
    x: crop.x + (crop.width - fraction.width) / 2,
    y: crop.y + (crop.height - fraction.height) / 2,
    ...fraction,
  });
}
