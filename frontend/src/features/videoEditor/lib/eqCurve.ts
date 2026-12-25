import {
  AUDIO_EQ_BASS_HZ,
  AUDIO_EQ_MID_HZ,
  AUDIO_EQ_MID_Q,
  AUDIO_EQ_TREBLE_HZ,
} from "@/shared/constants";
import type { AudioEffects } from "@/shared/types";

/** What the EQ does to each pitch, worked out as the browser's and the export's filters do. */

const SAMPLE_RATE = 48000;
export const EQ_LOWEST_HZ = 20;
export const EQ_HIGHEST_HZ = 20000;

type Biquad = [b0: number, b1: number, b2: number, a0: number, a1: number, a2: number];

function angular(hertz: number): { cos: number; sin: number } {
  const w = (2 * Math.PI * hertz) / SAMPLE_RATE;
  return { cos: Math.cos(w), sin: Math.sin(w) };
}

function cut(kind: "low" | "high", hertz: number): Biquad {
  const { cos, sin } = angular(hertz);
  const alpha = sin / Math.SQRT2;
  const sign = kind === "low" ? 1 : -1;
  const edge = (1 + sign * cos) / 2;
  return [edge, -sign * (1 + sign * cos), edge, 1 + alpha, -2 * cos, 1 - alpha];
}

function shelf(kind: "low" | "high", hertz: number, decibels: number): Biquad {
  const { cos, sin } = angular(hertz);
  const a = 10 ** (decibels / 40);
  const slope = Math.sqrt(a) * sin * Math.SQRT2;
  const sign = kind === "low" ? 1 : -1;
  const plus = a + 1;
  const minus = sign * (a - 1);
  return [
    a * (plus - minus * cos + slope),
    2 * a * sign * (a - 1 - sign * plus * cos),
    a * (plus - minus * cos - slope),
    plus + minus * cos + slope,
    -2 * sign * (a - 1 + sign * plus * cos),
    plus + minus * cos - slope,
  ];
}

function bell(hertz: number, decibels: number): Biquad {
  const { cos, sin } = angular(hertz);
  const a = 10 ** (decibels / 40);
  const alpha = sin / (2 * AUDIO_EQ_MID_Q);
  return [1 + alpha * a, -2 * cos, 1 - alpha * a, 1 + alpha / a, -2 * cos, 1 - alpha / a];
}

/** The filter's level at one pitch, in dB. */
function response([b0, b1, b2, a0, a1, a2]: Biquad, hertz: number): number {
  const phi = angular(hertz / 2).sin ** 2;
  const power = (x0: number, x1: number, x2: number) =>
    ((x0 + x1 + x2) / 2) ** 2 - phi * (4 * x0 * x2 * (1 - phi) + x1 * (x0 + x2));
  return 10 * Math.log10(Math.max(1e-12, power(b0, b1, b2) / power(a0, a1, a2)));
}

/** The level in dB at ``count`` pitches from 20 Hz to 20 kHz, evenly apart as heard. */
export function eqCurve(effects: AudioEffects, count: number): number[] {
  const filters: Biquad[] = [
    ...(effects.low_cut > 0 ? [cut("low", effects.low_cut)] : []),
    ...(effects.bass ? [shelf("low", AUDIO_EQ_BASS_HZ, effects.bass)] : []),
    ...(effects.mid ? [bell(AUDIO_EQ_MID_HZ, effects.mid)] : []),
    ...(effects.treble ? [shelf("high", AUDIO_EQ_TREBLE_HZ, effects.treble)] : []),
    ...(effects.high_cut > 0 ? [cut("high", effects.high_cut)] : []),
  ];
  return Array.from({ length: count }, (_, index) => {
    const hertz = EQ_LOWEST_HZ * (EQ_HIGHEST_HZ / EQ_LOWEST_HZ) ** (index / (count - 1));
    return filters.reduce((level, filter) => level + response(filter, hertz), 0);
  });
}

/** Where a pitch lies across the curve, 0..1. */
export function eqPosition(hertz: number): number {
  return Math.log(hertz / EQ_LOWEST_HZ) / Math.log(EQ_HIGHEST_HZ / EQ_LOWEST_HZ);
}
