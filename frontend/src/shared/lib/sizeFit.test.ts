import { describe, expect, it } from "vite-plus/test";
import type { ResizeMode } from "@/shared/types";
import { fittedSize, formatSizeFit } from "./sizeFit";

type Case = [[number, number], number, number, ResizeMode, boolean, [number, number] | null];

// Same table as backend/test_size_fit.py: both ports must land on the same sizes.
const CASES: Case[] = [
  [[3840, 2160], 2, 32, "larger", false, [1920, 1088]],
  [[2048, 1536], 2, 32, "larger", false, [1664, 1248]],
  [[3840, 2160], 2, 8, "larger", false, [1928, 1088]],
  [[2160, 3840], 2, 32, "larger", false, [1088, 1920]],
  [[1920, 1080], 2, 32, "larger", false, [1920, 1056]],
  [[1000, 1000], 4, 64, "larger", false, [960, 960]],
  [[1919, 1081], 64, 1, "larger", false, [1919, 1081]],
  [[1919, 1081], 64, 1, "larger", true, [1918, 1080]],
  [[1920, 1080], 1, 5, "larger", true, [1370, 770]],
  [[1000, 20], 1, 32, "larger", false, null],
  [[1000, 1000], 2, 32, "larger", false, [992, 992]],
  [[1000, 1000], 2, 32, "smaller", false, [1440, 1440]],
  [[1000, 1000], 2, 32, "both", false, [1440, 1440]],
  [[3840, 2160], 2, 32, "smaller", false, [3840, 2144]],
  [[3840, 2160], 2, 32, "both", false, [1920, 1088]],
  [[1000, 20], 1, 32, "smaller", false, [7232, 160]],
  [[1000, 20], 1, 32, "both", false, [7232, 160]],
  [[1000, 1000], 1, 5, "smaller", true, [1020, 1020]],
];

describe("fittedSize", () => {
  it.each(CASES)(
    "%j at %s MP on a %s px grid (%s, even: %s)",
    (size, megapixels, multiple, mode, even, expected) => {
      const result = fittedSize(
        { width: size[0], height: size[1] },
        { megapixels, multiple, mode },
        even,
      );

      expect(result && [result.width, result.height]).toEqual(expected);
    },
  );
});

describe("formatSizeFit", () => {
  it.each([
    ["larger", "up to 2 MP, 32 px grid"],
    ["smaller", "at least 2 MP, 32 px grid"],
    ["both", "2 MP, 32 px grid"],
  ] as const)("names the %s budget", (mode, label) => {
    expect(formatSizeFit({ megapixels: 2, multiple: 32, mode })).toBe(label);
  });
});
