import {
  IDENTITY_CROP,
  isIdentityCrop,
  type CropRect,
  type Orientation,
  type RotationDegrees,
  type Size,
} from "@/shared/geometry/crop";
import {
  maskDraftsFromSpec,
  masksEqual,
  toMaskRegions,
  type MaskDraft,
} from "@/entities/edit/mask";
import { autoAdjustEqual } from "@/entities/edit/autoAdjust";
import {
  RESTING_ADJUST,
  adjustEqual,
  clampAdjust,
  effectEqual,
  isAdjustIdentity,
} from "@/entities/edit/colorAdjust";
import {
  IDENTITY_EPSILON,
  MIN_SCALE,
  clamp,
  cropFromSpec,
  sameNumber,
  sizeFitsEqual,
  specCropsEqual,
} from "@/shared/geometry/editSpec";
import { fittedSize } from "@/entities/edit/sizeFit";
import type {
  AutoAdjust,
  ColorAdjust,
  ImageEditSpec,
  ImageFill,
  SizeFit,
  StyleEffect,
} from "@/shared/types";

// Order as in backend/image_edit.py: fill, mask, crop, mirror, rotate, scale, adjust. Sizes round.

const QUARTER_TURNS: readonly RotationDegrees[] = [0, 90, 180, 270];

export interface ImageEditDraft {
  /** Kept generative fills, oldest first; each was generated on top of the one before. */
  fills: ImageFill[];
  masks: MaskDraft[];
  crop: CropRect;
  mirrorH: boolean;
  mirrorV: boolean;
  rotate: RotationDegrees;
  scale: number;
  /** Set by the Resize job; replaces `scale`, and any scale change clears it. */
  fit: SizeFit | null;
  adjust: ColorAdjust;
  effect: StyleEffect | null;
  /** The wand's last reading, so its dial can rescale it; never rendered. */
  autoAdjust: AutoAdjust | null;
}

export function emptyDraft(): ImageEditDraft {
  return {
    fills: [],
    masks: [],
    crop: IDENTITY_CROP,
    mirrorH: false,
    mirrorV: false,
    rotate: 0,
    scale: 1,
    fit: null,
    adjust: { ...RESTING_ADJUST },
    autoAdjust: null,
    effect: null,
  };
}

export function isIdentityEdit(draft: ImageEditDraft): boolean {
  return (
    draft.fills.length === 0 &&
    draft.masks.length === 0 &&
    isIdentityCrop(draft.crop) &&
    !draft.mirrorH &&
    !draft.mirrorV &&
    draft.rotate === 0 &&
    Math.abs(draft.scale - 1) < IDENTITY_EPSILON &&
    draft.fit === null &&
    isAdjustIdentity(draft.adjust, draft.effect)
  );
}

export function rotateBy(current: RotationDegrees, turns: number): RotationDegrees {
  const index = (QUARTER_TURNS.indexOf(current) + turns) % QUARTER_TURNS.length;
  return QUARTER_TURNS[(index + QUARTER_TURNS.length) % QUARTER_TURNS.length];
}

export function swapsAxes(rotate: RotationDegrees): boolean {
  return rotate === 90 || rotate === 270;
}

export function orientationOf(draft: ImageEditDraft): Orientation {
  return { rotate: draft.rotate, mirrorH: draft.mirrorH, mirrorV: draft.mirrorV };
}

export function croppedSize(source: Size, crop: CropRect): Size {
  return {
    width: Math.round(source.width * crop.width),
    height: Math.round(source.height * crop.height),
  };
}

/** Mirror moves pixels, not the frame. Scale follows the axis swap so it matches Pillow. */
export function outputDimensions(
  source: Size,
  crop: CropRect,
  rotate: RotationDegrees,
  scale: number,
  fit: SizeFit | null = null,
): Size {
  const cropped = croppedSize(source, crop);
  const turned = swapsAxes(rotate)
    ? { width: cropped.height, height: cropped.width }
    : { width: cropped.width, height: cropped.height };

  if (fit) {
    return fittedSize(turned, fit) ?? turned;
  }
  if (Math.abs(scale - 1) < IDENTITY_EPSILON) {
    return turned;
  }
  return {
    width: Math.max(1, Math.round(turned.width * scale)),
    height: Math.max(1, Math.round(turned.height * scale)),
  };
}

/** Scale that lands the output on targetWidth, against the rotated size: W is across. */
export function scaleForTargetWidth(
  source: Size,
  crop: CropRect,
  rotate: RotationDegrees,
  targetWidth: number,
): number {
  const full = outputDimensions(source, crop, rotate, 1);
  if (full.width <= 0) return 1;
  return clamp(targetWidth / full.width, MIN_SCALE, 1);
}

export function scaleForTargetHeight(
  source: Size,
  crop: CropRect,
  rotate: RotationDegrees,
  targetHeight: number,
): number {
  const full = outputDimensions(source, crop, rotate, 1);
  if (full.height <= 0) return 1;
  return clamp(targetHeight / full.height, MIN_SCALE, 1);
}

/** Scale that lands the longer cropped side on `targetLongSide`, never upscaling. */
export function scaleForLongSide(source: Size, crop: CropRect, targetLongSide: number): number {
  const cropped = croppedSize(source, crop);
  const longSide = Math.max(cropped.width, cropped.height);
  if (longSide <= 0) return 1;
  return clamp(targetLongSide / longSide, MIN_SCALE, 1);
}

export function toImageEditSpec(draft: ImageEditDraft): ImageEditSpec {
  return {
    fills: [...draft.fills],
    masks: toMaskRegions(draft.masks),
    crop: isIdentityCrop(draft.crop) ? null : { ...draft.crop },
    mirror_h: draft.mirrorH,
    mirror_v: draft.mirrorV,
    rotate: draft.rotate,
    scale: draft.scale,
    fit: draft.fit,
    adjust: clampAdjust(draft.adjust),
    auto_adjust: draft.autoAdjust,
    effect: draft.effect,
  };
}

export function draftFromSpec(spec: ImageEditSpec | null): ImageEditDraft {
  const draft = emptyDraft();
  if (!spec) return draft;

  return {
    fills: [...spec.fills],
    masks: maskDraftsFromSpec(spec.masks),
    crop: cropFromSpec(spec.crop),
    mirrorH: spec.mirror_h,
    mirrorV: spec.mirror_v,
    rotate: spec.rotate,
    scale: spec.scale,
    fit: spec.fit ?? null,
    adjust: { ...spec.adjust },
    autoAdjust: spec.auto_adjust ?? null,
    effect: spec.effect ?? null,
  };
}

/** Compared as specs, not drafts, because toImageEditSpec already normalizes a whole-frame crop. */
export function specsEqual(a: ImageEditSpec, b: ImageEditSpec): boolean {
  return (
    fillsEqual(a.fills, b.fills) &&
    masksEqual(a.masks, b.masks) &&
    specCropsEqual(a.crop, b.crop) &&
    a.mirror_h === b.mirror_h &&
    a.mirror_v === b.mirror_v &&
    a.rotate === b.rotate &&
    sameNumber(a.scale, b.scale) &&
    sizeFitsEqual(a.fit, b.fit) &&
    effectEqual(a.effect, b.effect) &&
    adjustEqual(a.adjust, b.adjust) &&
    autoAdjustEqual(a.auto_adjust ?? null, b.auto_adjust ?? null)
  );
}

/** By id: a fill's pixels are fixed at generation, so the same id is the same fill. */
export function fillsEqual(a: readonly ImageFill[], b: readonly ImageFill[]): boolean {
  return a.length === b.length && a.every((fill, index) => fill.id === b[index].id);
}

export function formatRotation(rotate: RotationDegrees): string {
  return `${rotate}°`;
}
