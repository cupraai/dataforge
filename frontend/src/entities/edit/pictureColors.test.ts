import { describe, expect, it } from "vite-plus/test";
import { mainColors } from "./pictureColors";

const pixels = (...colors: [number, number, number][]) =>
  colors.flatMap(([red, green, blue]) => [red, green, blue, 255]);

describe("mainColors", () => {
  it("names the colors a picture is made of, dark to light", () => {
    const half = Array.from({ length: 8 }, () => [250, 240, 230] as [number, number, number]);
    const rest = Array.from({ length: 8 }, () => [10, 20, 30] as [number, number, number]);

    expect(mainColors(pixels(...half, ...rest), 2)).toEqual(["#0A141E", "#FAF0E6"]);
  });

  it("averages near shades and lists a plain picture's color once", () => {
    expect(mainColors(pixels([100, 100, 100], [102, 102, 102]), 1)).toEqual(["#656565"]);
    expect(mainColors(pixels([5, 5, 5], [5, 5, 5], [5, 5, 5]))).toEqual(["#050505"]);
  });

  it("finds nothing without pixels", () => {
    expect(mainColors([])).toEqual([]);
  });
});
