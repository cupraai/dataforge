import { describe, expect, it } from "vite-plus/test";
import { STYLE_PRESETS } from "@/shared/constants";
import {
  COLOR_ADJUST_CASES,
  COLOR_EFFECT_CASES,
  COLOR_EFFECT_LUT_SIZE,
} from "@/test/colorAdjustCases";
import {
  RESTING_ADJUST,
  adjustEqual,
  adjustPixel,
  buildAdjustLut,
  changedAdjustCount,
  clampAdjust,
  compileColorTransform,
  effectGradient,
  formatAdjustValue,
  isAdjustIdentity,
  isGlobalIdentity,
} from "./colorAdjust";

describe("adjustPixel", () => {
  it("reproduces every answer backend/color_adjust.py gives", () => {
    expect(COLOR_ADJUST_CASES.length).toBeGreaterThan(300);
    for (const { adjust, input, output } of COLOR_ADJUST_CASES) {
      const result = adjustPixel(input, { ...RESTING_ADJUST, ...adjust });
      result.forEach((value, channel) => {
        expect(Math.abs(value - output[channel])).toBeLessThan(1e-5);
      });
    }
  });

  it("leaves every color alone at rest", () => {
    for (const color of [
      [0, 0, 0],
      [1, 1, 1],
      [0.2, 0.6, 0.9],
    ] as const) {
      adjustPixel(color, RESTING_ADJUST).forEach((value, channel) =>
        expect(value).toBeCloseTo(color[channel], 9),
      );
    }
  });
});

describe("effectGradient", () => {
  const stops = (preset: Parameters<typeof effectGradient>[0]) =>
    [...effectGradient(preset).matchAll(/rgb\((\d+) (\d+) (\d+)\)/g)].map((match) =>
      match.slice(1).map(Number),
    );

  it("paints the scene through the look itself", () => {
    expect(stops("noir").every(([r, g, b]) => r === g && g === b)).toBe(true);
    const warmth = (preset: "golden" | "arctic") =>
      stops(preset).reduce((sum, [r, , b]) => sum + r - b, 0);
    expect(warmth("golden")).toBeGreaterThan(warmth("arctic"));
  });
});

describe("buildAdjustLut", () => {
  const adjust = { ...RESTING_ADJUST, exposure: 0.3, warmth: 0.2, hue: 30 };

  it("holds the pixel function on a grid with red varying fastest", () => {
    const size = 5;
    const lut = buildAdjustLut(adjust, size);
    const [red, green, blue] = [4, 3, 1];

    const index = ((blue * size + green) * size + red) * 4;
    const expected = adjustPixel([red / 4, green / 4, blue / 4], adjust);
    expected.forEach((value, channel) => expect(lut[index + channel]).toBeCloseTo(value, 6));
    expect(lut[index + 3]).toBe(1);
  });

  it("blends every style over a grade as backend/color_adjust.py does", () => {
    const size = COLOR_EFFECT_LUT_SIZE;
    const presets = new Set(COLOR_EFFECT_CASES.map(({ effect }) => effect.preset));
    expect([...presets].sort()).toEqual(Object.keys(STYLE_PRESETS).sort());
    const luts = new Map<string, Float32Array>();
    for (const { adjust, effect, input, output } of COLOR_EFFECT_CASES) {
      const key = JSON.stringify([adjust, effect]);
      const lut = luts.get(key) ?? buildAdjustLut({ ...RESTING_ADJUST, ...adjust }, size, effect);
      luts.set(key, lut);
      const [red, green, blue] = input.map((value) => Math.round(value * (size - 1)));
      const index = ((blue * size + green) * size + red) * 4;
      output.forEach((value, channel) => {
        expect(Math.abs(lut[index + channel] - value)).toBeLessThan(1e-5);
      });
    }
  });

  it("is an identity cube at rest", () => {
    const lut = buildAdjustLut(RESTING_ADJUST, 3);

    const centre = 4 * 13;
    Array.from(lut.slice(centre, centre + 3)).forEach((value) => expect(value).toBeCloseTo(0.5, 6));
  });
});

describe("identity and equality", () => {
  it("counts any tool as a change, and detail tools as not touching the LUT", () => {
    expect(isAdjustIdentity(RESTING_ADJUST)).toBe(true);
    expect(isAdjustIdentity({ ...RESTING_ADJUST, noise_reduction: 0.1 })).toBe(false);
    expect(isGlobalIdentity({ ...RESTING_ADJUST, definition: 0.5, noise_reduction: 0.5 })).toBe(
      true,
    );
    expect(isGlobalIdentity({ ...RESTING_ADJUST, hue: 10 })).toBe(false);
  });

  it("compares every tool", () => {
    expect(adjustEqual(RESTING_ADJUST, { ...RESTING_ADJUST })).toBe(true);
    expect(adjustEqual(RESTING_ADJUST, { ...RESTING_ADJUST, tint: 0.01 })).toBe(false);
  });

  it("clamps float noise back inside each range", () => {
    const clamped = clampAdjust({
      ...RESTING_ADJUST,
      exposure: 1.0000001,
      hue: -181,
      definition: -0.2,
    });

    expect(clamped).toMatchObject({ exposure: 1, hue: -180, definition: 0 });
  });
});

describe("formatAdjustValue", () => {
  it("signs tones in hundredths and hue in degrees", () => {
    expect(formatAdjustValue("exposure", 0.24)).toBe("+24");
    expect(formatAdjustValue("shadows", -0.5)).toBe("-50");
    expect(formatAdjustValue("contrast", 0)).toBe("0");
    expect(formatAdjustValue("hue", 30.4)).toBe("+30°");
    expect(formatAdjustValue("hue", -90)).toBe("-90°");
  });
});

describe("compileColorTransform", () => {
  it("matches adjustPixel across tones, color cast, hue, and style effects", () => {
    const adjust = { ...RESTING_ADJUST, exposure: 0.35, contrast: 0.2, warmth: -0.25, hue: 25 };
    const effect = { preset: "golden" as const, strength: 0.75 };
    const transform = compileColorTransform(adjust, effect);
    const out: [number, number, number] = [0, 0, 0];

    for (const rgb of [
      [0, 0, 0],
      [64 / 255, 128 / 255, 192 / 255],
      [220 / 255, 180 / 255, 90 / 255],
      [1, 1, 1],
    ] as const) {
      transform(rgb[0], rgb[1], rgb[2], out);
      const expected = adjustPixel(rgb, adjust, effect);
      expect(out[0]).toBeCloseTo(expected[0], 6);
      expect(out[1]).toBeCloseTo(expected[1], 6);
      expect(out[2]).toBeCloseTo(expected[2], 6);
    }
    expect(changedAdjustCount(adjust)).toBe(4);
  });
});
