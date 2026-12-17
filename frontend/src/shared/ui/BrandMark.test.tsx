import { render } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import logo from "../../../../docs/assets/logo.svg?raw";
import { BrandMark } from "./BrandMark";

const RUN = /M(-?\d+) (-?\d+)h(\d+)v1h-\d+z/g;
// What only a running play shows (see components/_brand-mark.scss), and the glint's clip shape.
const HIDDEN_AT_REST =
  "clipPath, .brand-mark__face:not(.brand-mark__face--open), .brand-mark__blush, .brand-mark__effect";

function runPixels(d: string): string[] {
  return [...d.matchAll(RUN)].flatMap(([, x, y, width]) =>
    Array.from({ length: Number(width) }, (_, dx) => `${Number(x) + dx},${y}`),
  );
}

/** Each paint's pixels, sorted, so two drawings compare whatever their paints are called. */
function pixelGroups(paintOf: Map<string, string>): string[] {
  const groups = new Map<string, string[]>();
  for (const [pixel, paint] of paintOf) groups.set(paint, [...(groups.get(paint) ?? []), pixel]);
  return [...groups.values()].map((pixels) => pixels.sort().join(" ")).sort();
}

describe("BrandMark", () => {
  // The README and the docs show docs/assets/logo.svg, so an edit to the avatar must reach it.
  it("rests on the same pixels as docs/assets/logo.svg", () => {
    const { container } = render(<BrandMark />);
    const resting = new Map<string, string>();
    for (const path of container.querySelectorAll("path")) {
      if (path.closest(HIDDEN_AT_REST)) continue;
      for (const pixel of runPixels(path.getAttribute("d") ?? "")) {
        resting.set(pixel, path.getAttribute("class") ?? "");
      }
    }
    const logoPixels = new Map<string, string>();
    for (const [, fill = "", d = ""] of logo.matchAll(/<path fill="([^"]+)" d="([^"]+)"/g)) {
      for (const pixel of runPixels(d)) logoPixels.set(pixel, fill);
    }

    expect(pixelGroups(logoPixels)).toEqual(pixelGroups(resting));
  });
});
