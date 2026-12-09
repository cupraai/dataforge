import { describe, expect, it } from "vite-plus/test";
import { captionPreviewText, ideogramBoxes, ideogramCaptionIssues } from "./ideogramCaption";

const LAYOUT = '"compositional_deconstruction": {"background": "", "elements": []}';

describe("ideogramCaptionIssues", () => {
  it("finds nothing in a complete caption, or in JSON that is no Ideogram caption", () => {
    expect(ideogramCaptionIssues(`{"high_level_description": "A dog.", ${LAYOUT}}`)).toEqual([]);
    expect(ideogramCaptionIssues('{"caption": "A dog."}')).toEqual([]);
    expect(ideogramCaptionIssues('{"high_level_description": ')).toEqual([]);
  });

  it("names the required fields Ideogram would miss", () => {
    expect(ideogramCaptionIssues('{"high_level_description": "A dog."}')).toEqual([
      "Missing compositional_deconstruction",
    ]);
    expect(
      ideogramCaptionIssues('{"compositional_deconstruction": {"background": "A beach."}}'),
    ).toEqual(["Missing high_level_description", "Missing compositional_deconstruction.elements"]);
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
