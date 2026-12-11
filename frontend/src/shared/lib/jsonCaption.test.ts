import { describe, expect, it } from "vite-plus/test";
import { isJsonCaption, jsonCaptionError, jsonCaptionNote, readableJson } from "./jsonCaption";

describe("isJsonCaption", () => {
  it("reads a caption that opens with a brace as JSON", () => {
    expect(isJsonCaption('  \n{"a": 1}', ".txt")).toBe(true);
    expect(isJsonCaption("{", null)).toBe(true);
  });

  it("keeps prose and bracketed tags as text", () => {
    expect(isJsonCaption("A lighthouse at dusk.", ".txt")).toBe(false);
    expect(isJsonCaption("[style] a lighthouse", ".txt")).toBe(false);
    expect(isJsonCaption("", null)).toBe(false);
  });

  it("treats anything in a .json sidecar as JSON", () => {
    expect(isJsonCaption("", ".json")).toBe(true);
    expect(isJsonCaption("not json yet", ".json")).toBe(true);
  });
});

describe("jsonCaptionError", () => {
  it("is null for valid or blank text", () => {
    expect(jsonCaptionError('{"a": [1, 2]}')).toBeNull();
    expect(jsonCaptionError("   ")).toBeNull();
  });

  it("names the line and column of the problem", () => {
    expect(jsonCaptionError('{\n  "a": 1\n  "b": 2\n}')).toMatch(/line 3, column 3$/);
  });

  it("reports a cut-off document", () => {
    expect(jsonCaptionError('{"a": ')).toMatch(/end of input/);
  });
});

describe("jsonCaptionNote", () => {
  it("says why JSON does not parse, before anything Ideogram would make of it", () => {
    expect(jsonCaptionNote('{"high_level_description": ')).toMatch(/^Invalid JSON: .*end of input/);
  });

  it("names Ideogram's issues in one line", () => {
    expect(jsonCaptionNote('{"high_level_description": " "}')).toBe(
      "Ideogram: Empty high_level_description, missing compositional_deconstruction",
    );
  });

  it("is null for sound JSON, Ideogram's or another format's", () => {
    const layout = '"compositional_deconstruction": {"background": "", "elements": []}';
    expect(jsonCaptionNote(`{"high_level_description": "A dog.", ${layout}}`)).toBeNull();
    expect(jsonCaptionNote('{"caption": "A dog."}')).toBeNull();
  });
});

describe("readableJson", () => {
  it("lays out one-line JSON, keeping lists of plain values on one line", () => {
    const text = '{"a":"x","box":[1,2,3,4],"items":[{"b":[]}],"empty":{}}';

    expect(readableJson(text)).toBe(
      [
        "{",
        '  "a": "x",',
        '  "box": [1, 2, 3, 4],',
        '  "items": [',
        "    {",
        '      "b": []',
        "    }",
        "  ],",
        '  "empty": {}',
        "}",
      ].join("\n"),
    );
  });

  it("keeps JSON already laid out, and text that does not parse, as written", () => {
    for (const text of ['{\n"a": 1}', "{broken", "a prose prompt"]) {
      expect(readableJson(text)).toBe(text);
    }
  });
});
