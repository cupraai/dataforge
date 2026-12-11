import { jsonLanguage } from "@codemirror/lang-json";
import { describe, expect, it, vi } from "vite-plus/test";
import { ideogramElementRanges } from "./codeEditorIdeogramMarkers";

// The setup file stubs the JSON language for component tests; this needs its parser.
vi.unmock("@codemirror/lang-json");

function starts(doc: string): string[] {
  return ideogramElementRanges(jsonLanguage.parser.parse(doc), doc).map(({ from }) =>
    doc.slice(from, from + 6),
  );
}

describe("ideogramElementRanges", () => {
  it("finds each element of the layout in order, whatever its kind", () => {
    const doc = JSON.stringify(
      {
        high_level_description: "A street.",
        style_description: { elements: [{ type: "nested" }] },
        compositional_deconstruction: {
          background: "",
          elements: [{ type: "obj" }, "loose", { type: "text" }],
        },
      },
      null,
      2,
    );

    expect(starts(doc)).toEqual(["{\n    ", '"loose', "{\n    "]);
  });

  it("finds nothing without a layout array", () => {
    expect(starts('{"compositional_deconstruction": {"elements": {}}}')).toEqual([]);
    expect(starts('{"elements": [{"bbox": [0, 0, 1, 1]}]}')).toEqual([]);
  });
});
