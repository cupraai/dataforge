import { AUDIO_PITCH_MAX_SEMITONES } from "@/shared/constants";
import {
  RESTING_EFFECTS,
  effectsEqual,
  fittedFades,
  isEffectsIdentity,
} from "@/entities/edit/audioEffects";
import { IDENTITY_CROP, isIdentityCrop, type CropRect, type Size } from "@/shared/geometry/crop";
import { snapToFrame } from "@/shared/geometry/frameGrid";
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
import { wholePercent } from "@/entities/edit/sliderUnits";
import { formatDurationPrecise } from "@/shared/lib/format";
import type { ValueUnit } from "@/shared/lib/numberText";
import type {
  AudioEffects,
  AudioLevel,
  AutoAdjust,
  ColorAdjust,
  SizeFit,
  StyleEffect,
  VideoEditSpec,
  VideoFrameRate,
  VideoProjectFadeCurve,
} from "@/shared/types";

/** Output lengths in seconds, the clip lengths video trainers commonly take. */
export const TRIM_LENGTH_PRESETS = [3, 4, 5, 7, 9] as const;

/** 4k+1 frame counts used by video trainers (Wan, HunyuanVideo, LTX, CogVideoX). */
export const TRAINER_FRAME_PRESETS = [49, 81, 121] as const;

/** Converts a target output frame count into played seconds at the saved frame rate. */
export function secondsForFrameCount(
  frames: number,
  frameRate: VideoFrameRate | null,
  frameDuration: number,
): number | null {
  const fps = frameRate ?? (frameDuration > 0 ? 1 / frameDuration : 0);
  if (!Number.isFinite(fps) || fps <= 0) return null;
  return frames / fps;
}

export const MIN_TRIM_SECONDS = 0.1;

/** A trim that reaches this close to the end is sent as "run to the end". */
const TRIM_END_EPSILON = 1e-3;

export interface VideoEditDraft {
  trimStart: number;
  trimEnd: number;
  masks: MaskDraft[];
  crop: CropRect;
  speed: number;
  scale: number;
  /** Set by the Resize job; replaces `scale`, and any scale change clears it. */
  fit: SizeFit | null;
  /** The saved file's frame rate; null keeps the source's. Applied on save, not in preview. */
  frameRate: VideoFrameRate | null;
  volume: number;
  fadeIn: number;
  fadeOut: number;
  fadeCurve: VideoProjectFadeCurve;
  level: AudioLevel;
  pitch: number;
  audioEffects: AudioEffects;
  adjust: ColorAdjust;
  effect: StyleEffect | null;
  /** The wand's last reading, so its dial can rescale it; never rendered. */
  autoAdjust: AutoAdjust | null;
  /** Re-encoded so the browser can play it: renders even with nothing else changed. */
  transcode: boolean;
}

/** What trimming reads of a draft; the audio edit trims with the same rules. */
export type TrimDraft = Pick<VideoEditDraft, "trimStart" | "trimEnd" | "speed">;

/** Sizes even-truncate to match backend/video_edit.py crop= and scale= filters. */
export function evenTrunc(value: number): number {
  return Math.trunc(value / 2) * 2;
}

/** Matches backend `even_crop_part`: even-truncates on the six decimals ffmpeg receives. */
function evenPart(size: number, fraction: number): number {
  if (size <= 0) return 0;
  return Math.max(2, evenTrunc(size * Number(fraction.toFixed(6))));
}

/** Smallest 6-decimal scale whose `evenPart` lands on `target` (even-truncated), never > 1. */
function scaleForEvenAxis(full: number, target: number): number {
  if (full <= 0 || !Number.isFinite(target)) return 1;
  const evenTarget = Math.max(2, evenTrunc(target));
  if (evenTarget >= full) return 1;
  const raw = clamp(evenTarget / full, MIN_SCALE, 1);
  let scaled = Math.ceil(raw * 1_000_000);
  let factor = Math.min(1, scaled / 1_000_000);
  while (factor < 1 && evenPart(full, factor) < evenTarget) {
    scaled += 1;
    factor = Math.min(1, scaled / 1_000_000);
  }
  return factor;
}

export function emptyDraft(duration: number): VideoEditDraft {
  return {
    trimStart: 0,
    trimEnd: Number.isFinite(duration) && duration > 0 ? duration : 0,
    masks: [],
    crop: IDENTITY_CROP,
    speed: 1,
    scale: 1,
    fit: null,
    frameRate: null,
    volume: 1,
    fadeIn: 0,
    fadeOut: 0,
    fadeCurve: "equal_power",
    level: "unchanged",
    pitch: 0,
    audioEffects: { ...RESTING_EFFECTS },
    adjust: { ...RESTING_ADJUST },
    autoAdjust: null,
    effect: null,
    transcode: false,
  };
}

/** Refits a draft to a corrected duration; browsers extend late-starting streams. */
export function draftForDuration(
  draft: VideoEditDraft,
  previous: number,
  duration: number,
): VideoEditDraft {
  const trimEnd =
    draft.trimEnd >= previous - TRIM_END_EPSILON ? duration : Math.min(draft.trimEnd, duration);
  if (trimEnd === draft.trimEnd) return draft;
  return fittedFades({ ...draft, trimStart: Math.min(draft.trimStart, trimEnd), trimEnd });
}

export function isIdentityEdit(draft: VideoEditDraft, duration: number): boolean {
  return (
    draft.trimStart < TRIM_END_EPSILON &&
    draft.trimEnd >= duration - TRIM_END_EPSILON &&
    draft.masks.length === 0 &&
    isIdentityCrop(draft.crop) &&
    Math.abs(draft.speed - 1) < IDENTITY_EPSILON &&
    Math.abs(draft.scale - 1) < IDENTITY_EPSILON &&
    draft.fit === null &&
    draft.frameRate === null &&
    Math.abs(draft.volume - 1) < IDENTITY_EPSILON &&
    draft.fadeIn < IDENTITY_EPSILON &&
    draft.fadeOut < IDENTITY_EPSILON &&
    draft.level === "unchanged" &&
    draft.pitch === 0 &&
    isEffectsIdentity(draft.audioEffects) &&
    isAdjustIdentity(draft.adjust, draft.effect) &&
    !draft.transcode
  );
}

export function clampTrimStart(value: number, draft: TrimDraft, duration: number): number {
  return clamp(value, 0, Math.max(0, Math.min(draft.trimEnd, duration) - MIN_TRIM_SECONDS));
}

export function clampTrimEnd(value: number, draft: TrimDraft, duration: number): number {
  return clamp(value, Math.min(draft.trimStart + MIN_TRIM_SECONDS, duration), duration);
}

/** A clamped trim re-snaps inward to a frame boundary. */
export function snapTrimStart(
  value: number,
  draft: TrimDraft,
  duration: number,
  frameDuration: number,
): number {
  const snapped = snapToFrame(value, frameDuration);
  const clamped = clampTrimStart(snapped, draft, duration);
  if (clamped === snapped) return snapped;
  return Math.max(0, Math.floor(clamped / frameDuration) * frameDuration);
}

export function snapTrimEnd(
  value: number,
  draft: TrimDraft,
  duration: number,
  frameDuration: number,
): number {
  // Full length stays exact, or snapping short of the last frame would read as a trim.
  if (value >= duration - frameDuration / 2) return duration;

  const snapped = snapToFrame(value, frameDuration);
  const clamped = clampTrimEnd(snapped, draft, duration);
  if (clamped === snapped) return snapped;
  return Math.min(duration, Math.ceil(clamped / frameDuration) * frameDuration);
}

/** `seconds` of output from the in point in whole frames; slides back or `null` if too short. */
export function trimForLength(
  seconds: number,
  draft: TrimDraft,
  duration: number,
  frameDuration: number,
): { trimStart: number; trimEnd: number } | null {
  const frames = Math.round((seconds * draft.speed) / frameDuration);
  if (frames * frameDuration > duration + frameDuration / 2) return null;

  const lastStart = Math.max(0, Math.floor(duration / frameDuration - frames + 1e-6));
  const startFrame = Math.min(Math.round(draft.trimStart / frameDuration), lastStart);
  const trimEnd = (startFrame + frames) * frameDuration;
  return {
    trimStart: startFrame * frameDuration,
    // As with a dragged handle: an end within half a frame of the duration runs to the end.
    trimEnd: trimEnd >= duration - frameDuration / 2 ? duration : trimEnd,
  };
}

export function hasTrimLength(seconds: number, draft: TrimDraft, frameDuration: number): boolean {
  const span = draft.trimEnd - draft.trimStart;
  return Math.abs(span - seconds * draft.speed) < frameDuration / 2;
}

/** Explains disabled length presets once at least one preset exceeds the clip's length. */
export function trimLengthHint(
  draft: TrimDraft,
  duration: number,
  frameDuration: number,
): string | undefined {
  if (!Number.isFinite(duration) || duration <= 0) return undefined;
  const allFit = TRIM_LENGTH_PRESETS.every((seconds) =>
    Boolean(trimForLength(seconds, draft, duration, frameDuration)),
  );
  if (allFit) return undefined;
  if (Math.abs(draft.speed - 1) > IDENTITY_EPSILON) {
    const available = formatDurationPrecise(duration / draft.speed);
    return available ? `At ${draft.speed}× speed, this clip is ${available} long.` : undefined;
  }
  const length = formatDurationPrecise(duration);
  return length ? `This clip is ${length} long.` : undefined;
}

export function croppedSize(source: Size, crop: CropRect): Size {
  return {
    width: evenTrunc(source.width * crop.width),
    height: evenTrunc(source.height * crop.height),
  };
}

export function outputDimensions(
  source: Size,
  crop: CropRect,
  scale: number,
  fit: SizeFit | null = null,
): Size {
  const cropped = croppedSize(source, crop);
  if (fit) {
    return fittedSize(cropped, fit, true) ?? cropped;
  }
  if (Math.abs(scale - 1) < IDENTITY_EPSILON) {
    return cropped;
  }
  return { width: evenPart(cropped.width, scale), height: evenPart(cropped.height, scale) };
}

export function scaleForTargetWidth(source: Size, crop: CropRect, targetWidth: number): number {
  return scaleForEvenAxis(croppedSize(source, crop).width, targetWidth);
}

export function scaleForTargetHeight(source: Size, crop: CropRect, targetHeight: number): number {
  return scaleForEvenAxis(croppedSize(source, crop).height, targetHeight);
}

/** Scale that lands the longer cropped side on `targetLongSide`, never upscaling. */
export function scaleForLongSide(source: Size, crop: CropRect, targetLongSide: number): number {
  const cropped = croppedSize(source, crop);
  return scaleForEvenAxis(Math.max(cropped.width, cropped.height), targetLongSide);
}

export function outputDuration(draft: TrimDraft): number {
  return Math.max(0, draft.trimEnd - draft.trimStart) / draft.speed;
}

/** Track position, shared so the playing and paused markers cannot drift apart by a pixel. */
export function trackPercent(seconds: number, duration: number): string {
  // An unusable duration spans a second: the handles sit at 0 and nothing divides by zero.
  const span = Number.isFinite(duration) && duration > 0 ? duration : 1;
  return `${(Math.min(seconds, span) / span) * 100}%`;
}

/** Where a source moment lands in the rendered file. Display only: trims stay in source seconds. */
export function outputTime(seconds: number, speed: number): number {
  if (!Number.isFinite(speed) || speed <= 0) return seconds;
  return seconds / speed;
}

export function toVideoEditSpec(draft: VideoEditDraft, duration: number): VideoEditSpec {
  const runsToTheEnd = draft.trimEnd >= duration - TRIM_END_EPSILON;
  return {
    trim_start: draft.trimStart,
    trim_end: runsToTheEnd ? null : draft.trimEnd,
    masks: toMaskRegions(draft.masks),
    crop: isIdentityCrop(draft.crop) ? null : { ...draft.crop },
    speed: draft.speed,
    scale: draft.scale,
    fit: draft.fit,
    frame_rate: draft.frameRate,
    volume: draft.volume,
    fade_in: draft.fadeIn,
    fade_out: draft.fadeOut,
    fade_curve: draft.fadeCurve,
    level: draft.level,
    pitch: draft.pitch,
    audio_effects: { ...draft.audioEffects },
    adjust: clampAdjust(draft.adjust),
    auto_adjust: draft.autoAdjust,
    effect: draft.effect,
    transcode: draft.transcode,
  };
}

export function draftFromSpec(spec: VideoEditSpec | null, duration: number): VideoEditDraft {
  const draft = emptyDraft(duration);
  if (!spec) return draft;

  return fittedFades({
    trimStart: Math.min(spec.trim_start, draft.trimEnd),
    trimEnd: spec.trim_end == null ? draft.trimEnd : Math.min(spec.trim_end, draft.trimEnd),
    masks: maskDraftsFromSpec(spec.masks),
    crop: cropFromSpec(spec.crop),
    speed: spec.speed,
    scale: spec.scale,
    fit: spec.fit ?? null,
    frameRate: spec.frame_rate ?? null,
    volume: spec.volume,
    fadeIn: spec.fade_in ?? 0,
    fadeOut: spec.fade_out ?? 0,
    fadeCurve: spec.fade_curve ?? "equal_power",
    level: spec.level ?? "unchanged",
    pitch: Math.max(
      -AUDIO_PITCH_MAX_SEMITONES,
      Math.min(AUDIO_PITCH_MAX_SEMITONES, spec.pitch ?? 0),
    ),
    audioEffects: spec.audio_effects ? { ...spec.audio_effects } : { ...RESTING_EFFECTS },
    adjust: { ...spec.adjust },
    autoAdjust: spec.auto_adjust ?? null,
    effect: spec.effect ?? null,
    transcode: spec.transcode,
  });
}

/** Compared as specs, not drafts: toVideoEditSpec normalizes trim-to-end and full crops. */
export function specsEqual(a: VideoEditSpec, b: VideoEditSpec): boolean {
  return (
    sameNumber(a.trim_start, b.trim_start) &&
    (a.trim_end == null || b.trim_end == null
      ? a.trim_end == b.trim_end
      : sameNumber(a.trim_end, b.trim_end)) &&
    masksEqual(a.masks, b.masks) &&
    specCropsEqual(a.crop, b.crop) &&
    sameNumber(a.speed, b.speed) &&
    sameNumber(a.scale, b.scale) &&
    sizeFitsEqual(a.fit, b.fit) &&
    (a.frame_rate ?? null) === (b.frame_rate ?? null) &&
    sameNumber(a.volume, b.volume) &&
    sameNumber(a.fade_in ?? 0, b.fade_in ?? 0) &&
    sameNumber(a.fade_out ?? 0, b.fade_out ?? 0) &&
    (a.fade_curve ?? "equal_power") === (b.fade_curve ?? "equal_power") &&
    (a.level ?? "unchanged") === (b.level ?? "unchanged") &&
    (a.pitch ?? 0) === (b.pitch ?? 0) &&
    effectsEqual(a.audio_effects ?? RESTING_EFFECTS, b.audio_effects ?? RESTING_EFFECTS) &&
    effectEqual(a.effect, b.effect) &&
    adjustEqual(a.adjust, b.adjust) &&
    autoAdjustEqual(a.auto_adjust ?? null, b.auto_adjust ?? null) &&
    a.transcode === b.transcode
  );
}

/** Audio-affecting subset for normalize measurement so visual edits do not re-measure loudness. */
export function videoLoudnessKey(spec: VideoEditSpec): VideoEditSpec {
  return {
    trim_start: spec.trim_start,
    trim_end: spec.trim_end ?? null,
    masks: [],
    crop: null,
    speed: spec.speed,
    scale: 1,
    fit: null,
    frame_rate: null,
    volume: spec.volume,
    fade_in: spec.fade_in,
    fade_out: spec.fade_out,
    fade_curve: spec.fade_curve,
    level: "unchanged",
    pitch: spec.pitch,
    audio_effects: { ...spec.audio_effects },
    adjust: { ...RESTING_ADJUST },
    effect: null,
    auto_adjust: null,
    transcode: false,
  };
}

export function formatVolume(volume: number): string {
  return volume === 0 ? "Mute" : `${Math.round(volume * 100)}%`;
}

/** The volume sliders' percentage. */
export const volumePercent: ValueUnit = {
  format: (value) => formatVolume(value / 100),
  parse: (text) => (/^mute$/i.test(text.trim()) ? 0 : wholePercent.parse(text)),
};
