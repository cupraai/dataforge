import { describe, expect, it } from "vite-plus/test";
import {
  captionPreviewText,
  ideogramBoxes,
  ideogramCaptionIssues,
  isIdeogramCaption,
} from "./ideogramCaption";

const LAYOUT = '"compositional_deconstruction": {"background": "", "elements": []}';

function withElements(elements: unknown[], style?: unknown): string {
  return JSON.stringify({
    high_level_description: "A poster.",
    ...(style === undefined ? {} : { style_description: style }),
    compositional_deconstruction: { background: "", elements },
  });
}

describe("isIdeogramCaption", () => {
  it("is a JSON object with a description, whatever else it lacks", () => {
    expect(isIdeogramCaption('{"high_level_description": ""}')).toBe(true);
    expect(isIdeogramCaption(`  {"high_level_description": "A dog.", ${LAYOUT}}`)).toBe(true);
  });

  it("is not prose, broken JSON, or JSON without a description", () => {
    for (const text of [
      "A dog.",
      '{"high_level_description": ',
      `{${LAYOUT}}`,
      '["high_level_description"]',
    ]) {
      expect(isIdeogramCaption(text)).toBe(false);
    }
  });
});

describe("ideogramCaptionIssues", () => {
  it("finds nothing in a complete caption, or in JSON that is no Ideogram caption", () => {
    expect(ideogramCaptionIssues(`{"high_level_description": "A dog.", ${LAYOUT}}`)).toEqual([]);
    expect(ideogramCaptionIssues('{"caption": "A dog."}')).toEqual([]);
    expect(ideogramCaptionIssues(`{${LAYOUT}}`)).toEqual([]);
    expect(ideogramCaptionIssues('{"high_level_description": ')).toEqual([]);
  });

  it("names the required fields Ideogram would miss", () => {
    expect(ideogramCaptionIssues('{"high_level_description": "A dog."}')).toEqual([
      "Missing compositional_deconstruction",
    ]);
    expect(
      ideogramCaptionIssues(
        '{"high_level_description": " ", "compositional_deconstruction": {"background": "A beach."}}',
      ),
    ).toEqual(["Empty high_level_description", "Missing compositional_deconstruction.elements"]);
  });

  it("checks the style against Ideogram's limits", () => {
    expect(
      ideogramCaptionIssues(
        withElements([], { photo: "35mm", art_style: "flat", color_palette: ["#FFD700", "#FFF"] }),
      ),
    ).toEqual([
      "Style has both photo and art_style: use photo for photographs only",
      'Style color_palette has "#FFF", not #RRGGBB',
    ]);
    expect(
      ideogramCaptionIssues(withElements([], { color_palette: Array(17).fill("#000000") })),
    ).toEqual(["Style color_palette has 17 colors, over 16"]);
  });

  it("checks each element by its number", () => {
    expect(
      ideogramCaptionIssues(
        withElements([
          { type: "obj", bbox: [0, 0, 1000, 1000], desc: "Fine.", color_palette: ["#abcdef"] },
          { type: "shape", desc: "A circle." },
          { type: "text", desc: "A sign." },
          { type: "obj", bbox: [500, 0, 100, 1000], desc: "Upside down." },
          { type: "obj", bbox: [0, 0, 10, 1200], color_palette: Array(6).fill("#000000") },
        ]),
      ),
    ).toEqual([
      "Element 2 type is not obj or text",
      "Element 3 is text without text",
      "Element 4 bbox is not [y_min, x_min, y_max, x_max] within 0-1000",
      "Element 5 has no desc",
      "Element 5 bbox is not [y_min, x_min, y_max, x_max] within 0-1000",
      "Element 5 color_palette has 6 colors, over 5",
    ]);
  });

  it("warns when the compact prompt runs past Ideogram's limit", () => {
    const text = withElements([{ type: "obj", desc: "x".repeat(10_000) }]);

    expect(ideogramCaptionIssues(text)).toEqual([
      `${JSON.stringify(JSON.parse(text)).length.toLocaleString("en-US")} characters as compact ` +
        "JSON, over Ideogram's 10,000: the last elements may be lost",
    ]);
  });

  it("names the order the top-level keys belong in", () => {
    const text = `{${LAYOUT}, "style_description": {}, "high_level_description": "A dog."}`;

    expect(ideogramCaptionIssues(text)).toEqual([
      "Keys out of order: high_level_description, style_description, compositional_deconstruction",
    ]);
  });
});

describe("captionPreviewText", () => {
  it("shows an Ideogram caption's description", () => {
    expect(captionPreviewText(`{\n  "high_level_description": " A dog. ",\n  ${LAYOUT}\n}`)).toBe(
      "A dog.",
    );
  });

  it("shows any other caption as it is", () => {
    for (const text of [
      "A dog on a beach.",
      '{"caption": "A dog."}',
      '{"high_level_description": "", "style_description": {}}',
      '{"high_level_description": 3}',
      '{"high_level_description": "A dog.",',
    ]) {
      expect(captionPreviewText(text)).toBe(text);
    }
  });
});

describe("ideogramBoxes", () => {
  function caption(elements: unknown[]): string {
    return JSON.stringify({
      high_level_description: "A street.",
      compositional_deconstruction: { background: "", elements },
    });
  }

  it("reads [y_min, x_min, y_max, x_max] boxes, numbered by element", () => {
    const text = caption([
      { type: "obj", desc: "No box" },
      { type: "text", bbox: [30, 50, 140, 950], text: "OPEN", desc: "Sign" },
      { type: "obj", bbox: [600, 900, 500, 1200], desc: "A car" },
    ]);

    expect(ideogramBoxes(text)).toEqual([
      { index: 1, top: 30, left: 50, bottom: 140, right: 950 },
      { index: 2, top: 500, left: 900, bottom: 600, right: 1000 },
    ]);
  });

  it("skips boxes that are not four numbers, and captions that do not parse", () => {
    expect(
      ideogramBoxes(caption([{ bbox: [1, 2, 3] }, { bbox: [1, 2, 3, "4"] }, { bbox: "0,0,1,1" }])),
    ).toEqual([]);
    expect(ideogramBoxes('{"compositional_deconstruction": {"elements": [')).toEqual([]);
  });
});
