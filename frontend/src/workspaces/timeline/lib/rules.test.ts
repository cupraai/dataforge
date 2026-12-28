import { describe, expect, it } from "vite-plus/test";
import { fadeCurveLevel as audioFadeCurveLevel } from "@/entities/edit/audioEffects";
import {
  CROP_ROUNDING_CASES,
  DUCKING_CASES,
  EASING_CASES,
  EXPORT_SIZE_CASES,
  FADE_CURVE_CASES,
  FADE_LEVEL_CASES,
  KEYFRAME_CASES,
  PLACEMENT_CASES,
} from "@/test/parityCases";
import {
  computePlacement,
  croppedDimensions,
  duckLevel,
  duckPresence,
  ease,
  exportSize,
  fadeCurveLevel,
  fadeLevelAt,
  isAnimated,
  keyframeValue,
} from "./rules";

describe("timeline rule parity with Python", () => {
  it("matches every export_dimensions answer including the 7680 px cap", () => {
    expect(EXPORT_SIZE_CASES.length).toBeGreaterThanOrEqual(15);
    for (const { project, size, orientation, expected } of EXPORT_SIZE_CASES) {
      expect(exportSize(project, { size, orientation })).toEqual(expected);
    }
  });

  it("matches every cropped_dimensions answer including 6-decimal quantization", () => {
    expect(CROP_ROUNDING_CASES.length).toBeGreaterThanOrEqual(8);
    for (const { source, crop, expected } of CROP_ROUNDING_CASES) {
      expect(croppedDimensions(source, crop)).toEqual(expected);
    }
  });

  it("matches every placement_box answer including MAX_RENDER_DIMENSION clamp", () => {
    expect(PLACEMENT_CASES.length).toBeGreaterThanOrEqual(8);
    for (const { frame, canvas, fit, transform, expected } of PLACEMENT_CASES) {
      const actual = computePlacement(frame, canvas, fit, transform);
      expect(actual.centerX).toBeCloseTo(expected.centerX, 6);
      expect(actual.centerY).toBeCloseTo(expected.centerY, 6);
      expect(actual.width).toBe(expected.width);
      expect(actual.height).toBe(expected.height);
      expect(actual.rotation).toBeCloseTo(expected.rotation, 6);
    }
  });

  it("matches every fade_curve_level and fade_level answer across curves and overlaps", () => {
    expect(FADE_CURVE_CASES.length).toBeGreaterThanOrEqual(10);
    for (const { curve, progress, expected } of FADE_CURVE_CASES) {
      expect(fadeCurveLevel(curve, progress)).toBeCloseTo(expected, 7);
      expect(audioFadeCurveLevel(curve, progress)).toBeCloseTo(expected, 7);
    }
    expect(FADE_LEVEL_CASES.length).toBeGreaterThanOrEqual(12);
    for (const { duration, localTime, fadeIn, fadeOut, curve, expected } of FADE_LEVEL_CASES) {
      expect(fadeLevelAt(duration, localTime, fadeIn, fadeOut, curve)).toBeCloseTo(expected, 7);
    }
  });

  it("matches every easing curve and keyframe_value answer across all 5 curves", () => {
    expect(EASING_CASES.length).toBeGreaterThanOrEqual(35);
    for (const { easing, progress, expected } of EASING_CASES) {
      expect(ease(easing, progress)).toBeCloseTo(expected, 7);
    }
    expect(KEYFRAME_CASES.length).toBeGreaterThanOrEqual(5);
    for (const { keys, fallback, animated, samples } of KEYFRAME_CASES) {
      expect(isAnimated(keys)).toBe(animated);
      for (const { time, expected } of samples) {
        expect(keyframeValue(keys, time, fallback)).toBeCloseTo(expected, 7);
      }
    }
  });

  it("matches every duck_presence and duck_level answer", () => {
    expect(DUCKING_CASES.length).toBeGreaterThanOrEqual(5);
    for (const { spans, duckGain, samples } of DUCKING_CASES) {
      for (const { time, presence, level } of samples) {
        expect(duckPresence(spans, time)).toBeCloseTo(presence, 7);
        expect(duckLevel(spans, duckGain, time)).toBeCloseTo(level, 7);
      }
    }
  });
});
