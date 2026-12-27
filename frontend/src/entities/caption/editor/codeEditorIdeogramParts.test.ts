import { describe, expect, it, vi } from "vite-plus/test";
import { captionNotePosition, ideogramPartsOf } from "./codeEditorIdeogramParts";

// The setup file stubs the editor for component tests; this needs the real one.
vi.unmock("@codemirror/lang-json");
vi.unmock("@codemirror/state");
vi.unmock("@codemirror/view");
vi.unmock("@/entities/caption/editor/codeEditorIdeogramParts");
vi.unmock("@/entities/caption/editor/codeEditorJsonEdits");
vi.unmock("@/entities/caption/editor/codeEditorJsonWidgets");

const CAPTION = `{
  "high_level_description": "A street.",
  "style_description": { "medium": "photograph", "color_palette": ["#F2C9A0", "#nothex"] },
  "compositional_deconstruction": {
    "background": "",
    "elements": [
      { "type": "obj", "bbox": [100, 200, 300, 400], "desc": "A red door." },
      { "type": "text", "text": "OPEN" },
      "loose"
    ]
  }
}`;

const slice = (part: { from: number; to: number } | null) =>
  part && CAPTION.slice(part.from, part.to);

describe("ideogramPartsOf", () => {
  it("finds each element of the layout with its name and box", () => {
    const { elements, list } = ideogramPartsOf(CAPTION);

    expect(elements.map((element) => element.name)).toEqual(["A red door.", "OPEN", ""]);
    expect(slice(elements[0].box)).toBe("[100, 200, 300, 400]");
    expect(elements[0].box?.bounds).toEqual({ top: 100, left: 200, bottom: 300, right: 400 });
    expect(elements[0].box?.numbers.map(slice)).toEqual(["100", "200", "300", "400"]);
    expect(elements[1].box).toBeNull();
    expect(slice(list)?.startsWith("[")).toBe(true);
  });

  it("finds the colors, their palette and the values with a fixed list", () => {
    const { colors, palettes, choices } = ideogramPartsOf(CAPTION);

    // What is not #RRGGBB has no swatch, but still takes a place in the palette.
    expect(colors.map((color) => color.value)).toEqual(["#F2C9A0"]);
    expect(palettes).toMatchObject([{ count: 2, max: 16 }]);
    expect(choices.map(({ key, value }) => [key, value])).toEqual([
      ["medium", "photograph"],
      ["type", "obj"],
      ["type", "text"],
    ]);
  });

  it("offers an edit instruction's entry types", () => {
    const text = JSON.stringify({
      instruction_caption: {
        content_change_instructions: [{ type: "object_add", desc: "A cat." }],
      },
    });

    expect(ideogramPartsOf(text).choices[0]).toMatchObject({ key: "type", value: "object_add" });
  });

  it("keeps the parts that stand while the JSON is half typed", () => {
    const { elements, list } = ideogramPartsOf(CAPTION.slice(0, CAPTION.indexOf('"desc"')));

    expect(elements[0].box?.bounds).toEqual({ top: 100, left: 200, bottom: 300, right: 400 });
    expect(list).toBeNull();
  });

  it("finds nothing in other JSON", () => {
    expect(ideogramPartsOf('{"elements": [{"bbox": [0, 0, 1, 1]}]}').elements).toEqual([]);
    expect(ideogramPartsOf("A street.").elements).toEqual([]);
  });
});

describe("captionNotePosition", () => {
  it("is where the JSON stops parsing", () => {
    const text = '{"high_level_description": "A dog." "x": 1}';
    expect(captionNotePosition(text)).toBe(text.indexOf('"x"'));
  });

  it("is the element the note is about", () => {
    const valid = CAPTION.replace(', "#nothex"', "");
    const missing = valid.replace(', "desc": "A red door."', "");
    const box = valid.replace("[100, 200, 300, 400]", "[100, 200]");

    expect(missing.slice(0, captionNotePosition(missing)).endsWith("[100, 200, 300, 400]")).toBe(
      true,
    );
    expect(captionNotePosition(box)).toBe(box.indexOf("[100, 200]") + 1);
  });

  it("is the key the note names", () => {
    const text = '{"high_level_description": "", "compositional_deconstruction": {}}';
    expect(captionNotePosition(text)).toBe('{"high_level_description"'.length);
  });
});
