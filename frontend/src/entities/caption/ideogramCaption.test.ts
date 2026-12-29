import { describe, expect, it } from "vite-plus/test";
import {
  captionPreviewText,
  editsAsIdeogram,
  ideogramBoxes,
  ideogramIssues,
  ideogramProseTexts,
  updateIdeogramBox,
} from "./ideogramCaption";

const LAYOUT = '"compositional_deconstruction": {"background": "", "elements": []}';

function withElements(elements: unknown[], style?: unknown): string {
  return JSON.stringify({
    high_level_description: "A poster.",
    ...(style === undefined ? {} : { style_description: style }),
    compositional_deconstruction: { background: "", elements },
  });
}

describe("editsAsIdeogram", () => {
  it("is JSON naming one of Ideogram's top-level keys, even half typed", () => {
    for (const text of [
      `  {"high_level_description": "A dog.", ${LAYOUT}}`,
      '{"high_level_description": ',
      '{"compositional_deconstruction": {',
      '{"instruction_caption": {"high_',
    ]) {
      expect(editsAsIdeogram(text)).toBe(true);
    }
  });

  it("is JSON with no key yet, so a prompt started from a brace gets Ideogram's keys", () => {
    for (const text of ["{", "{}", '{""}', '{"high_level']) {
      expect(editsAsIdeogram(text)).toBe(true);
    }
  });

  it("is not prose, a list, or JSON keyed some other way", () => {
    for (const text of ["A dog.", '["high_level_description"]', '{"caption": "A dog."}', '{"a":']) {
      expect(editsAsIdeogram(text)).toBe(false);
    }
  });
});

describe("ideogramIssues", () => {
  it("finds nothing in a complete caption, or in JSON that is no Ideogram caption", () => {
    expect(ideogramIssues(`{"high_level_description": "A dog.", ${LAYOUT}}`)).toEqual([]);
    expect(ideogramIssues('{"caption": "A dog."}')).toEqual([]);
    expect(ideogramIssues(`{${LAYOUT}}`)).toEqual([]);
    expect(ideogramIssues('{"high_level_description": ')).toEqual([]);
  });

  it("names the required fields Ideogram would miss", () => {
    expect(ideogramIssues('{"high_level_description": "A dog."}')).toEqual([
      "Missing compositional_deconstruction",
    ]);
    expect(
      ideogramIssues(
        '{"high_level_description": " ", "compositional_deconstruction": {"background": "A beach."}}',
      ),
    ).toEqual(["Empty high_level_description", "Missing compositional_deconstruction.elements"]);
  });

  it("checks the style against Ideogram's limits", () => {
    expect(
      ideogramIssues(
        withElements([], { photo: "35mm", art_style: "flat", color_palette: ["#FFD700", "#FFF"] }),
      ),
    ).toEqual([
      "Style has both photo and art_style: use photo for photographs only",
      'Style color_palette has "#FFF", not #RRGGBB',
    ]);
    expect(ideogramIssues(withElements([], { color_palette: Array(17).fill("#000000") }))).toEqual([
      "Style color_palette has 17 colors, over 16",
    ]);
  });

  it("checks each element by its number", () => {
    expect(
      ideogramIssues(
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

    expect(ideogramIssues(text)).toEqual([
      `${JSON.stringify(JSON.parse(text)).length.toLocaleString("en-US")} characters as compact ` +
        "JSON, over Ideogram's 10,000: the last elements may be lost",
    ]);
  });

  it("names the order the top-level keys belong in", () => {
    const text = `{${LAYOUT}, "style_description": {}, "high_level_description": "A dog."}`;

    expect(ideogramIssues(text)).toEqual([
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
      { index: 1, top: 30, left: 50, bottom: 140, right: 950, desc: "Sign" },
      { index: 2, top: 500, left: 900, bottom: 600, right: 1000, desc: "A car" },
    ]);
  });

  it("skips boxes that are not four numbers, and JSON that is no Ideogram caption", () => {
    expect(
      ideogramBoxes(caption([{ bbox: [1, 2, 3] }, { bbox: [1, 2, 3, "4"] }, { bbox: "0,0,1,1" }])),
    ).toEqual([]);
    expect(ideogramBoxes('{"compositional_deconstruction": {"elements": []}}')).toEqual([]);
  });

  it("is null while the JSON does not parse", () => {
    expect(ideogramBoxes('{"compositional_deconstruction": {"elements": [')).toBeNull();
  });
});

/** An Ideogram 4.6 edit instruction, with these fields replacing the complete ones. */
function instruction(fields: Record<string, unknown> = {}, root: Record<string, unknown> = {}) {
  return JSON.stringify({
    instruction_caption: {
      high_level_instruction: "Give the cat from image 1 a red scarf.",
      content_change_instructions: [
        { type: "object_add", desc: "Add a red knitted scarf around the cat's neck." },
      ],
      content_that_stay_the_same: [
        { type: "character_reference:character_same", desc: "The cat from image 1." },
        { type: "background_reference", desc: "The sofa behind the cat in image 1." },
      ],
      style_change_instructions: [],
      style_that_stay_the_same: [{ type: "style_reference", desc: "The look of image 1." }],
      ...fields,
    },
    ...root,
  });
}

describe("Ideogram edit instructions", () => {
  it("are previewed by their summary and edited as Ideogram JSON", () => {
    expect(captionPreviewText(instruction())).toBe("Give the cat from image 1 a red scarf.");
    expect(editsAsIdeogram(instruction())).toBe(true);
  });

  it("find nothing in a complete instruction, pretty or compact", () => {
    expect(ideogramIssues(instruction())).toEqual([]);
    expect(ideogramIssues(JSON.stringify(JSON.parse(instruction()), null, 2))).toEqual([]);
  });

  it("name missing fields, stray keys and the key order Ideogram's verifier wants", () => {
    const reordered = JSON.stringify({
      instruction_caption: {
        content_change_instructions: [],
        content_that_stay_the_same: [],
        style_that_stay_the_same: [],
        high_level_instruction: "Snow on the roof.",
      },
    });

    expect(ideogramIssues(instruction({}, { target_canvas: { aspect_ratio: "1:1" } }))).toEqual([
      "target_canvas beside instruction_caption",
    ]);
    expect(ideogramIssues(reordered)).toEqual([
      "Missing style_change_instructions",
      "Keys out of order: high_level_instruction, content_change_instructions, " +
        "content_that_stay_the_same, style_change_instructions, style_that_stay_the_same",
    ]);
    expect(ideogramIssues(instruction({ high_level_instruction: " ", notes: "x" }))).toEqual([
      "Empty high_level_instruction",
      "Unknown notes in instruction_caption",
    ]);
  });

  it("check each entry's type against the list it is in", () => {
    const text = instruction({
      content_change_instructions: [
        { type: "object_modify", desc: "Recolour the sofa." },
        { desc: "Brighten the room.", type: "general_edits" },
        { type: "object_add", desc: "", bbox: [0, 0, 10, 10] },
      ],
      content_that_stay_the_same: [{ type: "object_remove", desc: "The lamp from image 1." }],
      style_change_instructions: "warmer",
    });

    expect(ideogramIssues(text)).toEqual([
      'Content change 1 type "object_modify" is not one Ideogram knows there',
      "Content change 2 keys out of order: type, desc",
      "Content change 3 has no desc",
      "Content change 3 has bbox: only type and desc",
      'Kept content 1 type "object_remove" is not one Ideogram knows there',
      "style_change_instructions is not a list",
    ]);
  });
});

describe("updateIdeogramBox", () => {
  it("updates only the targeted element bbox while preserving formatting and clamping 0-1000", () => {
    const source = [
      "{",
      '  "high_level_description": "A street.",',
      '  "compositional_deconstruction": {',
      '    "background": "Brick wall.",',
      '    "elements": [',
      '      { "type": "obj", "bbox": [100, 200, 400, 600], "desc": "Sign" },',
      '      { "type": "obj", "bbox": [500, 500, 900, 900], "desc": "Bicycle" }',
      "    ]",
      "  }",
      "}",
    ].join("\n");

    const updated = updateIdeogramBox(source, 1, {
      top: -20,
      left: 120.4,
      bottom: 850.6,
      right: 1200,
    });

    expect(updated).not.toBeNull();
    expect(updated).toContain('{ "type": "obj", "bbox": [100, 200, 400, 600], "desc": "Sign" }');
    expect(updated).toContain('{ "type": "obj", "bbox": [0, 120, 851, 1000], "desc": "Bicycle" }');
    expect(ideogramBoxes(updated!)).toEqual([
      { index: 0, top: 100, left: 200, bottom: 400, right: 600, desc: "Sign" },
      { index: 1, top: 0, left: 120, bottom: 851, right: 1000, desc: "Bicycle" },
    ]);
  });

  it("returns null for non-Ideogram or malformed JSON", () => {
    expect(
      updateIdeogramBox("plain text", 0, { top: 0, left: 0, bottom: 10, right: 10 }),
    ).toBeNull();
    expect(updateIdeogramBox("{broken", 0, { top: 0, left: 0, bottom: 10, right: 10 })).toBeNull();
  });
});

describe("ideogramProseTexts", () => {
  it("extracts prose values from Ideogram captions while skipping keys, boxes, palettes, and enums", () => {
    const caption = JSON.stringify({
      high_level_description: "A mountain lake.",
      style_description: {
        aesthetics: "serene, minimal",
        medium: "3d_render",
        color_palette: ["#E9A866", "#3D3A44"],
      },
      compositional_deconstruction: {
        background: "Pale orange sky.",
        elements: [
          {
            type: "text",
            bbox: [100, 200, 300, 800],
            text: "OPEN",
            desc: "Glowing sign.",
            color_palette: ["#FF0000"],
          },
        ],
      },
    });

    expect(ideogramProseTexts(caption)).toEqual([
      "A mountain lake.",
      "serene, minimal",
      "Pale orange sky.",
      "OPEN",
      "Glowing sign.",
    ]);
  });

  it("extracts prose values from Ideogram edit instructions while skipping entry types", () => {
    expect(ideogramProseTexts(instruction())).toEqual([
      "Give the cat from image 1 a red scarf.",
      "Add a red knitted scarf around the cat's neck.",
      "The cat from image 1.",
      "The sofa behind the cat in image 1.",
      "The look of image 1.",
    ]);
  });

  it("returns null for plain text, non-Ideogram JSON, and malformed JSON", () => {
    for (const text of [
      "Plain prose.",
      '{"caption": "A dog."}',
      "[1, 2]",
      '{"high_level_description":',
    ]) {
      expect(ideogramProseTexts(text)).toBeNull();
    }
  });
});
