import { describe, expect, it } from "vite-plus/test";
import { RESTING_EFFECTS } from "@/entities/edit/audioEffects";
import type { AudioEffects } from "@/shared/types";
import { eqCurve, eqPosition } from "./eqCurve";

const COUNT = 1001;

function levelAt(effects: Partial<AudioEffects>, hertz: number): number {
  const curve = eqCurve({ ...RESTING_EFFECTS, ...effects }, COUNT);
  return curve[Math.round(eqPosition(hertz) * (COUNT - 1))];
}

describe("eqCurve", () => {
  it("is flat at rest", () => {
    expect(eqCurve({ ...RESTING_EFFECTS }, 5)).toEqual([0, 0, 0, 0, 0]);
  });

  it("raises the lows or highs whole and half of it at the band's own pitch", () => {
    expect(levelAt({ bass: 6 }, 20)).toBeCloseTo(6, 0);
    expect(levelAt({ bass: 6 }, 120)).toBeCloseTo(3, 1);
    expect(levelAt({ bass: 6 }, 5000)).toBeCloseTo(0, 1);
    expect(levelAt({ treble: -8 }, 6000)).toBeCloseTo(-4, 1);
    expect(levelAt({ treble: -8 }, 19000)).toBeCloseTo(-8, 0);
  });

  it("peaks in the middle", () => {
    expect(levelAt({ mid: 9 }, 1000)).toBeCloseTo(9, 1);
    expect(levelAt({ mid: 9 }, 100)).toBeLessThan(1);
  });

  it("falls 3 dB at a cut and keeps falling beyond it", () => {
    expect(levelAt({ low_cut: 200 }, 200)).toBeCloseTo(-3, 0);
    expect(levelAt({ low_cut: 200 }, 50)).toBeCloseTo(-24, 0);
    expect(levelAt({ low_cut: 200 }, 4000)).toBeCloseTo(0, 1);
    expect(levelAt({ high_cut: 4000 }, 4000)).toBeCloseTo(-3, 0);
    expect(levelAt({ high_cut: 4000 }, 16000)).toBeLessThan(-24);
  });
});
