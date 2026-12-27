import {
  VIDEO_PROJECT_DUCK_RAMP_SECONDS,
  VIDEO_PROJECT_SIZE_PRESET_SHORT_SIDES,
} from "@/shared/constants";
import type {
  EditCropRect,
  VideoProjectEasing,
  VideoProjectExportSettings,
  VideoProjectFadeCurve,
  VideoProjectFitMode,
  VideoProjectKeyframe,
  VideoProjectOrientation,
  VideoProjectTransform,
} from "@/shared/types";

/** Pure timeline rules mirroring `dataforge/modules/timeline/rules.py`; no DOM, canvas or audio. */

export const MAX_PROJECT_DIMENSION = 7680;
/** Bounds scaled/padded intermediate layers so huge canvases at 8x scale cannot OOM ffmpeg. */
export const MAX_RENDER_DIMENSION = MAX_PROJECT_DIMENSION * 2;
const IDENTITY_EPSILON = 1e-9;

export interface Size {
  width: number;
  height: number;
}

export interface Placement {
  /** Center of the layer in canvas pixels. */
  centerX: number;
  centerY: number;
  width: number;
  height: number;
  rotation: number;
}

export function even(value: number): number {
  return Math.max(2, Math.floor(Math.round(value) / 2) * 2);
}

/** An evened frame whose short side is `shortSide` and whose long side is `ratio` times it. */
export function frameFromShortSide(
  shortSide: number,
  ratio: number,
  orientation: VideoProjectOrientation,
): Size {
  const short = even(shortSide);
  const long = orientation === "square" ? short : even(shortSide * ratio);
  return orientation === "portrait"
    ? { width: short, height: long }
    : { width: long, height: short };
}

export function projectOrientation(width: number, height: number): VideoProjectOrientation {
  if (width > height) return "landscape";
  if (width < height) return "portrait";
  return "square";
}

/** Source size swaps/squares for orientation; presets fix the short side, capped at 7680 px. */
export function exportSize(
  project: Size,
  settings: Pick<VideoProjectExportSettings, "size" | "orientation">,
): Size {
  const orientation = settings.orientation ?? projectOrientation(project.width, project.height);
  let longSide = Math.max(project.width, project.height);
  let shortSide = Math.min(project.width, project.height);
  if (settings.size !== "source") {
    const preset = VIDEO_PROJECT_SIZE_PRESET_SHORT_SIDES[settings.size];
    longSide = Math.round((preset * longSide) / shortSide);
    shortSide = preset;
    if (longSide > MAX_PROJECT_DIMENSION) {
      shortSide = Math.round((shortSide * MAX_PROJECT_DIMENSION) / longSide);
      longSide = MAX_PROJECT_DIMENSION;
    }
  }
  if (orientation === "landscape") return { width: even(longSide), height: even(shortSide) };
  if (orientation === "portrait") return { width: even(shortSide), height: even(longSide) };
  return { width: even(shortSide), height: even(shortSide) };
}

/** `trunc(size*f/2)*2` on the six decimals ffmpeg crop/scale filters receive. */
export function evenCropPart(size: number, fraction: number): number {
  return Math.max(2, Math.trunc((size * Number(fraction.toFixed(6))) / 2) * 2);
}

export function croppedDimensions(source: Size, crop: EditCropRect | null | undefined): Size {
  if (!crop) return { width: source.width, height: source.height };
  return {
    width: evenCropPart(source.width, crop.width),
    height: evenCropPart(source.height, crop.height),
  };
}

export function fitFactor(frame: Size, canvas: Size, fit: VideoProjectFitMode): number {
  const pick = fit === "fit" ? Math.min : Math.max;
  return pick(canvas.width / frame.width, canvas.height / frame.height);
}

/** Fit or fill, then `scale`, clamped to `MAX_RENDER_DIMENSION`. */
export function placedSize(
  frame: Size,
  canvas: Size,
  fit: VideoProjectFitMode,
  scale: number,
): Size {
  const factor = fitFactor(frame, canvas, fit) * scale;
  let width = Math.max(2, Math.round(frame.width * factor));
  let height = Math.max(2, Math.round(frame.height * factor));
  const largest = Math.max(width, height);
  if (largest > MAX_RENDER_DIMENSION) {
    const clamp = MAX_RENDER_DIMENSION / largest;
    width = Math.max(2, Math.round(width * clamp));
    height = Math.max(2, Math.round(height * clamp));
  }
  return { width, height };
}

export function computePlacement(
  frame: Size,
  canvas: Size,
  fit: VideoProjectFitMode,
  transform: Pick<VideoProjectTransform, "x" | "y" | "scale" | "rotation">,
): Placement {
  const { width, height } = placedSize(frame, canvas, fit, transform.scale);
  return {
    centerX: canvas.width / 2 + transform.x * canvas.width,
    centerY: canvas.height / 2 + transform.y * canvas.height,
    width,
    height,
    rotation: transform.rotation,
  };
}

/** A ramp's level for `progress` in 0..1; equal power is ffmpeg's quarter sine `qsin`. */
export function fadeCurveLevel(curve: VideoProjectFadeCurve, progress: number): number {
  const level = Math.min(1, Math.max(0, progress));
  return curve === "equal_power" ? Math.sin((level * Math.PI) / 2) : level;
}

/** 0..1 at `localTime` inside a clip; overlapping fades take the lower level. */
export function fadeLevelAt(
  duration: number,
  localTime: number,
  fadeIn: number,
  fadeOut: number,
  curve: VideoProjectFadeCurve = "linear",
): number {
  const inLen = Math.min(duration, Math.max(0, fadeIn));
  const outLen = Math.min(duration, Math.max(0, fadeOut));
  let level = 1;
  if (inLen > IDENTITY_EPSILON) level = Math.min(level, fadeCurveLevel(curve, localTime / inLen));
  if (outLen > IDENTITY_EPSILON) {
    level = Math.min(level, fadeCurveLevel(curve, (duration - localTime) / outLen));
  }
  return level;
}

export function ease(easing: VideoProjectEasing, progress: number): number {
  const u = Math.min(1, Math.max(0, progress));
  if (easing === "ease_in") return u * u;
  if (easing === "ease_out") return u * (2 - u);
  if (easing === "ease_in_out") return u * u * (3 - 2 * u);
  if (easing === "hold") return 0;
  return u;
}

export function keyframeValue(
  keys: readonly VideoProjectKeyframe[],
  time: number,
  fallback: number,
): number {
  if (keys.length === 0) return fallback;
  if (time <= keys[0].time) return keys[0].value;
  for (let index = 0; index + 1 < keys.length; index += 1) {
    const before = keys[index];
    const after = keys[index + 1];
    if (time < after.time) {
      const progress = (time - before.time) / (after.time - before.time);
      return before.value + (after.value - before.value) * ease(before.easing, progress);
    }
  }
  return keys[keys.length - 1].value;
}

/** One distinct value is a constant, as `is_animated` in the export reads it. */
export function isAnimated(keys: readonly VideoProjectKeyframe[]): boolean {
  return keys.some((key) => key.value !== keys[0].value);
}

/** 0 away from speech, 1 while it sounds; ramps of nearby spans add up, as the export's. */
export function duckPresence(spans: readonly [number, number][], time: number): number {
  const ramp = VIDEO_PROJECT_DUCK_RAMP_SECONDS;
  let total = 0;
  for (const [start, end] of spans) {
    const rise = Math.min(1, Math.max(0, (time - start + ramp) / ramp));
    const fall = Math.min(1, Math.max(0, (end + ramp - time) / ramp));
    total += Math.min(rise, fall);
  }
  return Math.min(1, total);
}

export function duckLevel(
  spans: readonly [number, number][],
  duckGain: number,
  time: number,
): number {
  return 1 - (1 - duckGain) * duckPresence(spans, time);
}
