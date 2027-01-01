import { AUDIO_PITCH_MAX_SEMITONES } from "@/shared/constants";
import {
  RESTING_EFFECTS,
  effectsEqual,
  fittedFades,
  isEffectsIdentity,
} from "@/entities/edit/audioEffects";
import { IDENTITY_EPSILON, sameNumber } from "@/shared/geometry/editSpec";
import type {
  AudioEditSpec,
  AudioEffects,
  AudioLevel,
  VideoProjectFadeCurve,
} from "@/shared/types";

/** The audio edit's draft and its wire form; trimming shares the video edit's rules. */

/** Trims land on a 10 ms grid: no frames to snap to, and finer is past what a handle can hit. */
export const AUDIO_TRIM_STEP = 0.01;

const TRIM_END_EPSILON = 1e-3;

export interface AudioEditDraft {
  trimStart: number;
  trimEnd: number;
  fadeIn: number;
  fadeOut: number;
  fadeCurve: VideoProjectFadeCurve;
  volume: number;
  level: AudioLevel;
  speed: number;
  pitch: number;
  effects: AudioEffects;
}

export function emptyAudioDraft(duration: number): AudioEditDraft {
  return {
    trimStart: 0,
    trimEnd: Number.isFinite(duration) && duration > 0 ? duration : 0,
    fadeIn: 0,
    fadeOut: 0,
    fadeCurve: "equal_power",
    volume: 1,
    level: "unchanged",
    speed: 1,
    pitch: 0,
    effects: { ...RESTING_EFFECTS },
  };
}

export function audioOutputDuration(draft: AudioEditDraft): number {
  return Math.max(0, draft.trimEnd - draft.trimStart) / draft.speed;
}

export function isIdentityAudioEdit(draft: AudioEditDraft, duration: number): boolean {
  return (
    draft.trimStart < TRIM_END_EPSILON &&
    draft.trimEnd >= duration - TRIM_END_EPSILON &&
    draft.fadeIn < IDENTITY_EPSILON &&
    draft.fadeOut < IDENTITY_EPSILON &&
    Math.abs(draft.volume - 1) < IDENTITY_EPSILON &&
    draft.level === "unchanged" &&
    Math.abs(draft.speed - 1) < IDENTITY_EPSILON &&
    draft.pitch === 0 &&
    isEffectsIdentity(draft.effects)
  );
}

export function toAudioEditSpec(draft: AudioEditDraft, duration: number): AudioEditSpec {
  const runsToTheEnd = draft.trimEnd >= duration - TRIM_END_EPSILON;
  return {
    trim_start: draft.trimStart,
    trim_end: runsToTheEnd ? null : draft.trimEnd,
    fade_in: draft.fadeIn,
    fade_out: draft.fadeOut,
    fade_curve: draft.fadeCurve,
    volume: draft.volume,
    level: draft.level,
    speed: draft.speed,
    pitch: draft.pitch,
    effects: { ...draft.effects },
  };
}

export function audioDraftFromSpec(spec: AudioEditSpec | null, duration: number): AudioEditDraft {
  const draft = emptyAudioDraft(duration);
  if (!spec) return draft;

  return fittedFades({
    trimStart: Math.min(spec.trim_start, draft.trimEnd),
    trimEnd: spec.trim_end == null ? draft.trimEnd : Math.min(spec.trim_end, draft.trimEnd),
    fadeIn: spec.fade_in,
    fadeOut: spec.fade_out,
    fadeCurve: spec.fade_curve,
    volume: spec.volume,
    level: spec.level,
    speed: spec.speed,
    pitch: Math.max(-AUDIO_PITCH_MAX_SEMITONES, Math.min(AUDIO_PITCH_MAX_SEMITONES, spec.pitch)),
    effects: { ...spec.effects },
  });
}

export function audioSpecsEqual(a: AudioEditSpec, b: AudioEditSpec): boolean {
  return (
    sameNumber(a.trim_start, b.trim_start) &&
    (a.trim_end == null || b.trim_end == null
      ? a.trim_end == b.trim_end
      : sameNumber(a.trim_end, b.trim_end)) &&
    sameNumber(a.fade_in, b.fade_in) &&
    sameNumber(a.fade_out, b.fade_out) &&
    a.fade_curve === b.fade_curve &&
    sameNumber(a.volume, b.volume) &&
    a.level === b.level &&
    sameNumber(a.speed, b.speed) &&
    a.pitch === b.pitch &&
    effectsEqual(a.effects, b.effects)
  );
}

/** The spec whose loudness a normalize answers to: everything before the level stage. */
export function loudnessKey(spec: AudioEditSpec): AudioEditSpec {
  return { ...spec, level: "unchanged" };
}
