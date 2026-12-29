import { describe, expect, it } from "vite-plus/test";
import { tokenizeCaptionWords } from "./captionTokens";

const SUNSET_IDEOGRAM = JSON.stringify({
  high_level_description:
    "A photograph of the sun setting behind a hazy mountain range over a calm lake at golden hour.",
  style_description: {
    aesthetics: "serene, minimal, warm",
    lighting: "soft orange glow across the sky",
    photo: "wide landscape shot at eye level",
    medium: "3d_render",
    color_palette: ["#E9A866", "#D9B48A", "#FFE7A8", "#3D3A44", "#55453D", "#C98A4E"],
  },
  compositional_deconstruction: {
    background: "A clear sky fading from pale peach above a calm lake.",
    elements: [
      {
        type: "obj",
        bbox: [345, 490, 420, 570],
        desc: "Small bright setting sun sitting in a dip of the mountain ridge.",
        color_palette: ["#FFE7A8", "#C98A4E"],
      },
      {
        type: "obj",
        bbox: [375, 0, 505, 1000],
        desc: "Layered mountain range in hazy silhouette.",
      },
      {
        type: "text",
        bbox: [515, 405, 780, 655],
        text: "OPEN",
        desc: "Neon sign along the shoreline.",
      },
    ],
  },
});

const EDIT_INSTRUCTION = JSON.stringify({
  instruction_caption: {
    high_level_instruction: "Give the cat from image 1 a red scarf.",
    content_change_instructions: [
      { type: "object_add", desc: "Add a knitted crimson scarf around the cat's neck." },
    ],
    content_that_stay_the_same: [
      { type: "character_reference:character_same", desc: "Keep the tabby cat unchanged." },
    ],
    style_change_instructions: [],
    style_that_stay_the_same: [
      { type: "style_reference", desc: "Match the warm studio lighting." },
    ],
  },
});

describe("tokenizeCaptionWords", () => {
  it("tokenizes plain text captions without stop words or outer apostrophes", () => {
    expect(tokenizeCaptionWords("The cat's 'golden' collar in a sunny room.")).toEqual([
      "cat's",
      "golden",
      "collar",
      "sunny",
      "room",
    ]);
  });

  it("extracts only human-readable prose from Ideogram JSON captions", () => {
    const tokens = tokenizeCaptionWords(SUNSET_IDEOGRAM);

    expect(tokens).toContain("mountain");
    expect(tokens).toContain("lake");
    expect(tokens).toContain("serene");
    expect(tokens).toContain("silhouette");
    expect(tokens).toContain("open");
    expect(tokens).toContain("neon");

    for (const forbidden of [
      "345",
      "490",
      "420",
      "570",
      "375",
      "505",
      "1000",
      "515",
      "405",
      "780",
      "655",
      "e9a866",
      "d9b48a",
      "ffe7a8",
      "3d3a44",
      "55453d",
      "c98a4e",
      "high",
      "description",
      "style",
      "compositional",
      "deconstruction",
      "aesthetics",
      "lighting",
      "photo",
      "medium",
      "color",
      "palette",
      "background",
      "elements",
      "type",
      "bbox",
      "desc",
      "obj",
      "text",
      "3d",
      "render",
    ]) {
      expect(tokens).not.toContain(forbidden);
    }
  });

  it("extracts prose from Ideogram edit instructions without entry types or keys", () => {
    const tokens = tokenizeCaptionWords(EDIT_INSTRUCTION);

    expect(tokens).toContain("cat");
    expect(tokens).toContain("scarf");
    expect(tokens).toContain("knitted");
    expect(tokens).toContain("crimson");
    expect(tokens).toContain("tabby");
    expect(tokens).toContain("studio");

    for (const forbidden of [
      "instruction",
      "caption",
      "content",
      "change",
      "instructions",
      "object",
      "character",
      "reference",
      "same",
      "type",
      "desc",
    ]) {
      expect(tokens).not.toContain(forbidden);
    }
  });

  it("returns no words for an Ideogram caption with only structural fields", () => {
    const emptyIdeogram = JSON.stringify({
      high_level_description: "",
      style_description: { medium: "photograph", color_palette: ["#3D3A44"] },
      compositional_deconstruction: {
        background: "   ",
        elements: [{ type: "obj", bbox: [10, 20, 300, 400], desc: "" }],
      },
    });

    expect(tokenizeCaptionWords(emptyIdeogram)).toEqual([]);
  });

  it("degrades gracefully on malformed or non-Ideogram JSON without throwing", () => {
    expect(() => tokenizeCaptionWords('{"high_level_description": "broken')).not.toThrow();
    expect(tokenizeCaptionWords('{"high_level_description": "broken')).toContain("broken");
    expect(tokenizeCaptionWords('{"caption": "A harbor boat"}')).toContain("harbor");
    expect(tokenizeCaptionWords('{"caption": "A harbor boat"}')).toContain("boat");
  });
});
