import { render } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import docsAnvilBuddy from "../../../../docs/assets/anvil-buddy.svg?raw";
import { AnvilBuddy } from "./AnvilBuddy";

const RUN = /M(-?\d+) (-?\d+)h(\d+)v1h-\d+z/g;
// What only a running play shows (see components/_anvil-buddy.scss), and the glint's clip shape.
const HIDDEN_AT_REST =
  "clipPath, .anvil-buddy__face:not(.anvil-buddy__face--open), .anvil-buddy__blush, .anvil-buddy__effect";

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

describe("AnvilBuddy", () => {
  // The README and the docs show docs/assets/anvil-buddy.svg, so an edit to the avatar must reach it.
  it("rests on the same pixels as docs/assets/anvil-buddy.svg", () => {
    const { container } = render(<AnvilBuddy />);
    const resting = new Map<string, string>();
    for (const path of container.querySelectorAll("path")) {
      if (path.closest(HIDDEN_AT_REST)) continue;
      for (const pixel of runPixels(path.getAttribute("d") ?? "")) {
        resting.set(pixel, path.getAttribute("class") ?? "");
      }
    }
    const docsPixels = new Map<string, string>();
    for (const [, fill = "", d = ""] of docsAnvilBuddy.matchAll(
      /<path fill="([^"]+)" d="([^"]+)"/g,
    )) {
      for (const pixel of runPixels(d)) docsPixels.set(pixel, fill);
    }

    expect(pixelGroups(docsPixels)).toEqual(pixelGroups(resting));
  });
});
