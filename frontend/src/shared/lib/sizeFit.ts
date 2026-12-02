import { MEGAPIXEL } from "@/shared/constants";
import type { SizeFit } from "@/shared/types";

// Port of backend/size_fit.py; both sides share one table of cases.

export interface FitSize {
  width: number;
  height: number;
}

function greatestCommonDivisor(a: number, b: number): number {
  return b === 0 ? a : greatestCommonDivisor(b, a % b);
}

/** `even` for video: yuv420p has no odd sizes, so the grid widens to a multiple of 2. */
export function gridMultiple(fit: SizeFit, even = false): number {
  return even ? (fit.multiple * 2) / greatestCommonDivisor(fit.multiple, 2) : fit.multiple;
}

/** The factor to the budget; exactly 1 for a frame the mode leaves to the grid trim. */
export function fitScale(size: FitSize, fit: SizeFit): number {
  const scale = Math.sqrt((fit.megapixels * MEGAPIXEL) / (size.width * size.height));
  if (fit.mode === "larger") return Math.min(1, scale);
  if (fit.mode === "smaller") return Math.max(1, scale);
  return scale;
}

/** The budget at the frame's aspect on the grid; `null` below one cell unless enlarged. */
export function fittedSize(size: FitSize, fit: SizeFit, even = false): FitSize | null {
  const { width, height } = size;
  if (width <= 0 || height <= 0) return null;

  const multiple = gridMultiple(fit, even);
  const scale = fitScale(size, fit);
  const target = {
    width: Math.max(multiple, Math.round((width * scale) / multiple) * multiple),
    height: Math.max(multiple, Math.round((height * scale) / multiple) * multiple),
  };
  if (scale > 1) return target;

  // Shrinking or trimming only: the grid may not reach past the source.
  const largestWidth = Math.floor(width / multiple) * multiple;
  const largestHeight = Math.floor(height / multiple) * multiple;
  if (largestWidth === 0 || largestHeight === 0) return null;
  return {
    width: Math.min(target.width, largestWidth),
    height: Math.min(target.height, largestHeight),
  };
}

const BUDGET_PREFIX: Record<SizeFit["mode"], string> = {
  larger: "up to ",
  smaller: "at least ",
  both: "",
};

export function formatSizeFit(fit: SizeFit): string {
  return `${BUDGET_PREFIX[fit.mode]}${fit.megapixels} MP, ${fit.multiple} px grid`;
}
