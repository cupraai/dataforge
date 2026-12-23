import { render } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import { CaptionSampleDiff } from "./CaptionSampleDiff";

const text = (before: string, after: string, whole = false) =>
  render(<CaptionSampleDiff before={before} after={after} whole={whole} />).container.textContent;

describe("CaptionSampleDiff", () => {
  it("shows a usual caption whole, and only the part around a change of a long one", () => {
    const long = "Mist hangs over the valley. ".repeat(20);

    expect(text("A lake at dawn.", "A lake at dusk.")).toMatch(/^A lake at .*\.$/);
    const shown = text(`${long}A red boat.`, `${long}A blue boat.`);
    expect(shown).toMatch(/^….*blue.*boat\.$/s);
    expect(shown.length).toBeLessThan(200);
    expect(text(`${long}A red boat.`, `${long}A blue boat.`, true)).not.toContain("…");
  });

  it("shows only the changed lines of a JSON caption", () => {
    const caption = (lighting: string) =>
      JSON.stringify({
        high_level_description: "A lake.",
        style_description: { aesthetics: "calm", lighting, medium: "photograph" },
        compositional_deconstruction: { background: "Hills.", elements: [] },
      });

    const shown = text(caption("soft"), caption("harsh"));

    expect(shown).toContain('"lighting"');
    expect(shown).toContain("harsh");
    expect(shown).not.toContain("A lake.");
    expect(shown).not.toContain("Hills.");
  });
});
