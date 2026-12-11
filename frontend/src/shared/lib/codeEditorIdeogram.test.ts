import { jsonLanguage } from "@codemirror/lang-json";
import { describe, expect, it, vi } from "vite-plus/test";
import { activeIdeogramElement, ideogramCompletions } from "./codeEditorIdeogram";
import { ideogramElementRanges } from "./codeEditorIdeogramMarkers";

// The setup file stubs the JSON language for component tests; this needs its parser.
vi.unmock("@codemirror/lang-json");

/** Completions at the `|` in `doc`. */
function at(doc: string, explicit = false) {
  const pos = doc.indexOf("|");
  const text = doc.slice(0, pos) + doc.slice(pos + 1);
  const found = ideogramCompletions(jsonLanguage.parser.parse(text), text, pos, explicit);
  return found && { ...found, labels: found.options.map((option) => option.label) };
}

describe("ideogramCompletions", () => {
  it("offers the keys that belong where a key is typed, minus those present", () => {
    expect(at('{"high_level_description": "A dog.", "|"}')?.labels).toEqual([
      "style_description",
      "compositional_deconstruction",
    ]);
    expect(at('{"style_description": {"medium": "photograph", "|"}}')?.labels).toEqual([
      "aesthetics",
      "lighting",
      "photo",
      "art_style",
      "color_palette",
    ]);
    expect(
      at('{"compositional_deconstruction": {"elements": [{"type": "obj", "|"}]}}')?.labels,
    ).toEqual(["bbox", "text", "desc", "color_palette"]);
  });

  it("counts the keys after the cursor while the half-typed key breaks the JSON", () => {
    const doc =
      '{"compositional_deconstruction": {"elements": [\n  {"type": "obj",\n  "|"\n  "desc": "A cat."}\n]}}';

    expect(at(doc)?.labels).toEqual(["bbox", "text", "color_palette"]);
  });

  it("replaces from the opening quote through the closing one", () => {
    const doc = '{"high_level_description": "A dog.", "sty|"}';
    const found = at(doc);
    const option = found?.options.find((o) => o.label === "style_description");

    expect(found).toMatchObject({ from: doc.indexOf('"sty'), to: doc.indexOf("|") + 1 });
    expect(found?.typed).toBe("sty");
    expect(option?.insert).toBe('"style_description": ');
  });

  it("offers the values Ideogram knows for type and medium", () => {
    expect(at('{"compositional_deconstruction": {"elements": [{"type": "|"}]}}')?.labels).toEqual([
      "obj",
      "text",
    ]);
    expect(at('{"style_description": {"medium": "ill|"}}')?.labels).toContain("3d_render");
    expect(at('{"type": "|"}')).toBeNull();
  });

  it("waits for a quote unless asked, and stays out of lists and free text", () => {
    expect(at('{"high_level_description": "A dog.", |}')).toBeNull();
    expect(at('{"high_level_description": "A dog.", |}', true)?.labels).toContain(
      "compositional_deconstruction",
    );
    expect(at('{"compositional_deconstruction": {"elements": [{}, "|"]}}')).toBeNull();
    expect(at('{"high_level_description": "A |dog."}')).toBeNull();
  });
});

describe("ideogramCompletions in an edit instruction", () => {
  it("offers the instruction at an empty root, and nothing beside it", () => {
    expect(at('{"|"}')?.labels).toEqual([
      "high_level_description",
      "style_description",
      "compositional_deconstruction",
      "instruction_caption",
    ]);
    expect(at('{"high_level_description": "A dog.", "|"}')?.labels).not.toContain(
      "instruction_caption",
    );
    expect(at('{"instruction_caption": {}, "|"}')).toBeNull();
  });

  it("offers the instruction's keys, then type and desc in each list", () => {
    expect(at('{"instruction_caption": {"high_level_instruction": "x", "|"}}')?.labels).toEqual([
      "content_change_instructions",
      "content_that_stay_the_same",
      "style_change_instructions",
      "style_that_stay_the_same",
    ]);
    expect(at('{"instruction_caption": {"style_change_instructions": [{"|"}]}}')?.labels).toEqual([
      "type",
      "desc",
    ]);
  });

  it("offers the types each list takes, matching past the colon", () => {
    const kept = at('{"instruction_caption": {"content_that_stay_the_same": [{"type": "|"}]}}');
    const change = at(
      '{"instruction_caption": {"content_change_instructions": [{"type": "object_reference:|"}]}}',
    );

    expect(kept?.labels).toContain("character_reference:character_same");
    expect(kept?.labels).not.toContain("object_remove");
    expect(change?.typed).toBe("object_reference:");
    expect(change?.labels).toContain("object_reference:object_move");
    expect(
      at('{"instruction_caption": {"style_that_stay_the_same": [{"type": "|"}]}}')?.labels,
    ).toEqual(["style_reference", "color_palette"]);
  });
});

describe("activeIdeogramElement", () => {
  it("is the element around the cursor, by its place in the list", () => {
    const text = '{"compositional_deconstruction": {"elements": [{"desc": "a"}, {"desc": "b"}]}}';
    const ranges = ideogramElementRanges(jsonLanguage.parser.parse(text), text);

    expect(activeIdeogramElement(ranges, text.indexOf('"b"'))).toBe(1);
    expect(activeIdeogramElement(ranges, text.indexOf('"a"'))).toBe(0);
    expect(activeIdeogramElement(ranges, text.indexOf("elements"))).toBeNull();
  });
});
