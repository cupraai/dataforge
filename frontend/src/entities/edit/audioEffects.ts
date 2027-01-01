import {
  AUDIO_HIGH_CUT_MAX_HZ,
  AUDIO_LOW_CUT_MIN_HZ,
  AUDIO_EQ_BASS_HZ,
  AUDIO_EQ_MID_HZ,
  AUDIO_EQ_MID_Q,
  AUDIO_EQ_TREBLE_HZ,
} from "@/shared/constants";
import type { AudioEffects, AudioLevel, VideoProjectFadeCurve } from "@/shared/types";

/** Preview sound shaping; the bands mirror backend `eq_filters`; NR comes from a server proxy. */

export const RESTING_EFFECTS: Readonly<AudioEffects> = {
  low_cut: 0,
  high_cut: 0,
  bass: 0,
  mid: 0,
  treble: 0,
  noise_reduction: 0,
};

/** A cut's Q is in dB here; ffmpeg's `p=2` Butterworth pair is a linear Q of 1/sqrt(2). */
export const BUTTERWORTH_Q_DB = 20 * Math.log10(Math.SQRT1_2);

const EPSILON = 1e-9;

export function isEqIdentity(effects: AudioEffects): boolean {
  return (
    !effects.low_cut &&
    !effects.high_cut &&
    Math.abs(effects.bass) < EPSILON &&
    Math.abs(effects.mid) < EPSILON &&
    Math.abs(effects.treble) < EPSILON
  );
}

export function isEffectsIdentity(effects: AudioEffects): boolean {
  return isEqIdentity(effects) && effects.noise_reduction < EPSILON;
}

export function effectsEqual(a: AudioEffects, b: AudioEffects): boolean {
  return (
    a.low_cut === b.low_cut &&
    a.high_cut === b.high_cut &&
    Math.abs(a.bass - b.bass) < EPSILON &&
    Math.abs(a.mid - b.mid) < EPSILON &&
    Math.abs(a.treble - b.treble) < EPSILON &&
    Math.abs(a.noise_reduction - b.noise_reduction) < EPSILON
  );
}

/** The fade shapes to choose from, in menu order. */
export const FADE_CURVES: ReadonlyArray<{
  value: VideoProjectFadeCurve;
  label: string;
  hint: string;
}> = [
  {
    value: "equal_power",
    label: "Equal power",
    hint: "Keeps a crossfade's loudness steady; best for music and ambience",
  },
  { value: "linear", label: "Linear", hint: "A straight ramp; dips in the middle of a crossfade" },
];

/** A ramp's level for `progress` 0..1; equal power is ffmpeg's quarter sine, `qsin`. */
export function fadeCurveLevel(curve: VideoProjectFadeCurve, progress: number): number {
  const level = Math.min(1, Math.max(0, progress));
  return curve === "equal_power" ? Math.sin((level * Math.PI) / 2) : level;
}

export interface EffectsChain {
  /** Connect the sound into this, and this chain's output on; both stay put across updates. */
  input: AudioNode;
  output: AudioNode;
  /** `held` bands stay in at 0 dB, so an animated band is never rewired mid-play. */
  update: (effects: AudioEffects, held?: readonly GainBand[]) => void;
  disconnect: () => void;
}

export type GainBand = "bass" | "mid" | "treble";

interface Band {
  node: BiquadFilterNode;
  gain?: GainBand;
  active: (effects: AudioEffects) => boolean;
  set: (effects: AudioEffects) => void;
}

/** Bands at rest are left out, as the render leaves out their filters. */
export function createEffectsChain(context: BaseAudioContext): EffectsChain {
  const input = context.createGain();
  const output = context.createGain();
  const band = (
    type: BiquadFilterType,
    frequency: number,
    q: number,
    active: Band["active"],
    set: Band["set"],
    gain?: GainBand,
  ): Band => {
    const node = context.createBiquadFilter();
    node.type = type;
    node.frequency.value = frequency;
    node.Q.value = q;
    return { node, gain, active, set };
  };
  const bands = [
    band(
      "highpass",
      AUDIO_EQ_BASS_HZ,
      BUTTERWORTH_Q_DB,
      (effects) => effects.low_cut > 0,
      (effects) => (bands[0].node.frequency.value = effects.low_cut),
    ),
    band(
      "lowshelf",
      AUDIO_EQ_BASS_HZ,
      0,
      (effects) => Math.abs(effects.bass) >= EPSILON,
      (effects) => (bands[1].node.gain.value = effects.bass),
      "bass",
    ),
    band(
      "peaking",
      AUDIO_EQ_MID_HZ,
      AUDIO_EQ_MID_Q,
      (effects) => Math.abs(effects.mid) >= EPSILON,
      (effects) => (bands[2].node.gain.value = effects.mid),
      "mid",
    ),
    band(
      "highshelf",
      AUDIO_EQ_TREBLE_HZ,
      0,
      (effects) => Math.abs(effects.treble) >= EPSILON,
      (effects) => (bands[3].node.gain.value = effects.treble),
      "treble",
    ),
    band(
      "lowpass",
      AUDIO_EQ_TREBLE_HZ,
      BUTTERWORTH_Q_DB,
      (effects) => effects.high_cut > 0,
      (effects) => (bands[4].node.frequency.value = effects.high_cut),
    ),
  ];

  let path = "";
  const connect = (active: Band[]) => {
    input.disconnect();
    for (const { node } of bands) node.disconnect();
    let last: AudioNode = input;
    for (const { node } of active) {
      last.connect(node);
      last = node;
    }
    last.connect(output);
  };
  const update = (effects: AudioEffects, held: readonly GainBand[] = []) => {
    const active = bands.filter(
      (entry) => entry.active(effects) || (entry.gain !== undefined && held.includes(entry.gain)),
    );
    for (const entry of active) entry.set(effects);
    // Rewired only when a band comes or goes, so dragging a gain does not click.
    const next = active.map((entry) => entry.node.type).join(",");
    if (next !== path) {
      path = next;
      connect(active);
    }
  };
  connect([]);

  return {
    input,
    output,
    update,
    disconnect: () => {
      input.disconnect();
      output.disconnect();
      for (const { node } of bands) node.disconnect();
    },
  };
}

/** A cut is stored as 0 when off; its dial shows off at the end where it stops cutting. */
export function lowCutFromDial(value: number): number {
  return value < AUDIO_LOW_CUT_MIN_HZ ? 0 : value;
}

export function highCutFromDial(value: number): number {
  return value >= AUDIO_HIGH_CUT_MAX_HZ ? 0 : value;
}

export function highCutDial(effects: AudioEffects): number {
  return effects.high_cut || AUDIO_HIGH_CUT_MAX_HZ;
}

export function formatDecibels(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  if (rounded === 0) return "0 dB";
  return `${rounded > 0 ? "+" : "\u2212"}${Math.abs(rounded)} dB`;
}

export function formatHertz(value: number): string {
  if (!value) return "Off";
  return value >= 1000 ? `${Math.round(value / 100) / 10} kHz` : `${Math.round(value)} Hz`;
}

/** Level options shared by the audio and video quick editors. */
export const AUDIO_LEVELS: ReadonlyArray<{ value: AudioLevel; label: string; hint: string }> = [
  { value: "unchanged", label: "As is", hint: "Keeps the level; a boost can clip." },
  { value: "limit", label: "Limit peaks", hint: "Holds peaks under -1 dB." },
  { value: "normalize", label: "Normalize", hint: "Brings it to -14 LUFS, then limits peaks." },
];

export interface FadeRangeDraft {
  trimStart: number;
  trimEnd: number;
  speed: number;
  fadeIn: number;
  fadeOut: number;
}

export interface FadeEnvelopeDraft extends FadeRangeDraft {
  fadeCurve: VideoProjectFadeCurve;
}

/** Fades fit the output; a trim or retime that shortens it shortens them, out side first. */
export function fittedFades<T extends FadeRangeDraft>(draft: T): T {
  const length = Math.max(0, draft.trimEnd - draft.trimStart) / draft.speed;
  const fadeIn = Math.min(draft.fadeIn, length);
  const fadeOut = Math.min(draft.fadeOut, length - fadeIn);
  if (fadeIn === draft.fadeIn && fadeOut === draft.fadeOut) return draft;
  return { ...draft, fadeIn, fadeOut };
}

/** What the fades leave of the gain at source second `time`, as afade draws them. */
export function fadeGainAt(draft: FadeEnvelopeDraft, time: number): number {
  const into = (time - draft.trimStart) / draft.speed;
  const length = Math.max(0, draft.trimEnd - draft.trimStart) / draft.speed;
  const left = length - into;
  let level = 1;
  if (draft.fadeIn > EPSILON) {
    level = Math.min(level, fadeCurveLevel(draft.fadeCurve, into / draft.fadeIn));
  }
  if (draft.fadeOut > EPSILON) {
    level = Math.min(level, fadeCurveLevel(draft.fadeCurve, left / draft.fadeOut));
  }
  return level;
}

export function formatPitch(semitones: number): string {
  if (semitones === 0) return "0";
  return semitones > 0 ? `+${semitones}` : `\u2212${-semitones}`;
}

export function formatHighCut(value: number): string {
  return formatHertz(highCutFromDial(value));
}
