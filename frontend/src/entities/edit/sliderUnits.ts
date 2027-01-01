import { AUDIO_HIGH_CUT_MAX_HZ } from "@/shared/constants";
import {
  formatDecibels,
  formatHertz,
  formatHighCut,
  formatPitch,
} from "@/entities/edit/audioEffects";
import { formatAdjustValue, type AdjustTool } from "@/entities/edit/colorAdjust";
import { parseNumber, readScaled, type ValueUnit } from "@/shared/lib/numberText";

/** "Off" or a number of hertz, where a k suffix ("1.2k", "1.2 kHz") means thousands. */
function parseHertz(text: string, off: number): number | null {
  if (text.trim().toLowerCase() === "off") return off;
  const parsed = parseNumber(text);
  if (!parsed) return null;
  return parsed.suffix.startsWith("k") ? parsed.value * 1000 : parsed.value;
}

/** A 0–1 value shown as a whole percentage. */
export const percent: ValueUnit = {
  format: (value) => `${Math.round(value * 100)}%`,
  parse: readScaled(100),
};

/** A share that is stored as its percentage. */
export const wholePercent: ValueUnit = {
  format: (value) => `${Math.round(value)}%`,
  parse: readScaled(1),
};

export const megapixels: ValueUnit = {
  format: (value) => `${value.toFixed(2)} MP`,
  parse: readScaled(1),
};

export const speed: ValueUnit = {
  format: (value) => `${value.toFixed(2)}×`,
  parse: readScaled(1),
};

export const seconds: ValueUnit = {
  format: (value) => `${value.toFixed(2)} s`,
  parse: readScaled(1),
};

/** Fades move in tenths, so a second decimal would always be zero. */
export const fadeSeconds: ValueUnit = {
  format: (value) => `${value.toFixed(1)} s`,
  parse: seconds.parse,
};

export const semitones: ValueUnit = {
  format: (value) => `${formatPitch(value)} st`,
  parse: readScaled(1),
};

export const degrees: ValueUnit = {
  format: (value) => `${Math.round(value)}°`,
  parse: readScaled(1),
};

/** A 0–1 strength shown as a plain 0–100 number, like the wand's amount. */
export const amount: ValueUnit = {
  format: (value) => String(Math.round(value * 100)),
  parse: readScaled(100),
};

export const decibels: ValueUnit = { format: formatDecibels, parse: readScaled(1) };

/** The low cut's dial, which is off at its bottom end. */
export const lowCut: ValueUnit = { format: formatHertz, parse: (text) => parseHertz(text, 0) };

/** The high cut's dial, which is off at its top end. */
export const highCut: ValueUnit = {
  format: formatHighCut,
  parse: (text) => parseHertz(text, AUDIO_HIGH_CUT_MAX_HZ),
};

/** A strength where nothing reads as "Off". */
function offAtZero(unit: ValueUnit): ValueUnit {
  return {
    format: (value) => (value === 0 ? "Off" : unit.format(value)),
    parse: (text) => (text.trim().toLowerCase() === "off" ? 0 : unit.parse(text)),
  };
}

export const strength = offAtZero(percent);
export const wholeStrength = offAtZero(wholePercent);

/** A color tool as the gallery shows it: hue in degrees, the rest as -100 to +100. */
export function adjustUnit(tool: AdjustTool): ValueUnit {
  return {
    format: (value) => formatAdjustValue(tool, value),
    parse: readScaled(tool === "hue" ? 1 : 100),
  };
}
