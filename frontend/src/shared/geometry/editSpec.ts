import { clampCrop, IDENTITY_CROP, type CropRect } from "./crop";
import type { EditCropRect, SizeFit } from "@/shared/types";

/** What the image and video specs share: the scale presets and the crop's wire form. */

export const SCALE_PRESETS = [1, 0.75, 0.5, 0.25] as const;

export const SCALE_DOWN_PRESETS = SCALE_PRESETS.filter((value) => value < 1);

/** Standard training bucket resolutions for the longer output side. */
export const LONG_SIDE_PRESETS = [512, 768, 1024, 1280, 1536] as const;

const DEFAULT_LONG_SIDE = 1024;

export const MIN_SCALE = 0.05;

export type SavedSizeMode = "keep" | "scale" | "long" | "mp";

/** Editor-side sizing choice so Scale and Long side do not fight over shared pixel sizes. */
export type SizeIntent = { kind: "scale"; scale: number } | { kind: "long"; pixels: number };

const SCALE_MATCH_EPSILON = 1e-6;

export function isScalePreset(scale: number): boolean {
  return SCALE_DOWN_PRESETS.some((preset) => Math.abs(scale - preset) < SCALE_MATCH_EPSILON);
}

export function isLongSidePreset(pixels: number): boolean {
  return LONG_SIDE_PRESETS.includes(pixels as (typeof LONG_SIDE_PRESETS)[number]);
}

/** Bucket presets that can shrink `croppedLongSide` without dipping below `minLongSide`. */
export function fittingLongSidePresets(croppedLongSide: number, minLongSide: number): number[] {
  if (croppedLongSide <= 0) return [];
  return LONG_SIDE_PRESETS.filter((pixels) => pixels < croppedLongSide && pixels >= minLongSide);
}

/** Prefers 1024 when it fits; else the largest fitting preset below it, or smallest above. */
export function defaultLongSidePreset(fitting: readonly number[]): number | null {
  if (fitting.length === 0) return null;
  if (fitting.includes(DEFAULT_LONG_SIDE)) return DEFAULT_LONG_SIDE;
  let below: number | null = null;
  for (const pixels of fitting) {
    if (pixels < DEFAULT_LONG_SIDE) below = pixels;
  }
  return below ?? fitting[0];
}

/** Infers the editor's sizing intent when opening or resetting to a stored spec. */
export function initialSizeIntent(
  scale: number,
  fit: SizeFit | null,
  croppedLongSide: number,
  outputLongSide: number,
  minLongSide: number,
): SizeIntent | null {
  if (fit !== null || Math.abs(scale - 1) < SCALE_MATCH_EPSILON) return null;
  if (isScalePreset(scale)) return { kind: "scale", scale };
  if (
    isLongSidePreset(outputLongSide) &&
    outputLongSide < croppedLongSide &&
    outputLongSide >= minLongSide
  ) {
    return { kind: "long", pixels: outputLongSide };
  }
  return { kind: "scale", scale };
}

/** What a browser previews through `playbackRate`, as backend schemas bound it. */
export const MIN_SPEED = 0.25;
export const MAX_SPEED = 4;
/** Typed speeds land on hundredths, as precise as the field shows them. */
export const SPEED_STEP = 0.01;

export const IDENTITY_EPSILON = 1e-9;

export function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

export function sameNumber(a: number, b: number): boolean {
  return Math.abs(a - b) < IDENTITY_EPSILON;
}

export function cropFromSpec(crop: EditCropRect | null | undefined): CropRect {
  return crop
    ? clampCrop({ x: crop.x, y: crop.y, width: crop.width, height: crop.height })
    : IDENTITY_CROP;
}

export function sizeFitsEqual(
  a: SizeFit | null | undefined,
  b: SizeFit | null | undefined,
): boolean {
  if (a == null || b == null) return (a ?? null) === (b ?? null);
  return sameNumber(a.megapixels, b.megapixels) && a.multiple === b.multiple && a.mode === b.mode;
}

export function specCropsEqual(
  a: EditCropRect | null | undefined,
  b: EditCropRect | null | undefined,
): boolean {
  if (a == null || b == null) return (a ?? null) === (b ?? null);
  return (
    sameNumber(a.x, b.x) &&
    sameNumber(a.y, b.y) &&
    sameNumber(a.width, b.width) &&
    sameNumber(a.height, b.height)
  );
}
