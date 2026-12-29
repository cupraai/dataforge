import { describe, expect, it } from "vite-plus/test";
import { makeItem } from "@/test/galleryItemDialog";
import { buildCaptionVocabulary } from "./captionVocabulary";
import type { GalleryItem } from "@/shared/types";

function captioned(name: string, description: string): GalleryItem {
  return makeItem(name, {
    caption: { description: description, has_description: true, status: "text" },
  });
}

function labels(entries: ReturnType<typeof buildCaptionVocabulary>): string[] {
  return entries.map((entry) => entry.label);
}

describe("buildCaptionVocabulary", () => {
  it("ranks the words captions use most", () => {
    const entries = buildCaptionVocabulary([
      captioned("a.png", "mountain lake at sunrise"),
      captioned("b.png", "mountain lake in fog"),
      captioned("c.png", "mountain ridge"),
    ]);

    expect(labels(entries).slice(0, 2)).toEqual(["mountain", "lake"]);
    expect(entries[0]).toMatchObject({ label: "mountain", count: 3, kind: "word" });
  });

  it("leaves stop words out", () => {
    const entries = buildCaptionVocabulary([
      captioned("a.png", "the harbour and the boats"),
      captioned("b.png", "the harbour at dawn"),
    ]);

    expect(labels(entries)).not.toContain("the");
    expect(labels(entries)).not.toContain("and");
    expect(labels(entries)).toContain("harbour");
  });

  it("offers comma tags that more than one caption uses", () => {
    const entries = buildCaptionVocabulary([
      captioned("a.png", "wide angle shot, golden hour, harbour"),
      captioned("b.png", "wide angle shot, blue hour, harbour"),
    ]);

    const tags = entries.filter((entry) => entry.kind === "tag").map((entry) => entry.label);
    expect(tags).toContain("wide angle shot");
    expect(tags).toContain("harbour");
    expect(tags).not.toContain("golden hour");
  });

  it("counts a repeated tag once per caption", () => {
    const entries = buildCaptionVocabulary([
      captioned("a.png", "harbour, harbour, boats"),
      captioned("b.png", "harbour, boats"),
    ]);

    const harbour = entries.find((entry) => entry.label === "harbour" && entry.kind === "tag");
    expect(harbour?.count).toBe(2);
  });

  it("ignores uncaptioned files", () => {
    const entries = buildCaptionVocabulary([
      makeItem("blank.png", {
        caption: { description: null, has_description: false, status: "none" },
      }),
      captioned("a.png", "harbour"),
    ]);

    expect(labels(entries)).toEqual(["harbour"]);
  });

  it("returns nothing for a folder without captions", () => {
    expect(buildCaptionVocabulary([])).toEqual([]);
  });

  it("extracts prose words and comma tags from Ideogram JSON without keys, boxes, or hex", () => {
    const makeIdeogram = (desc: string, elementDesc: string) =>
      JSON.stringify({
        high_level_description: desc,
        style_description: {
          aesthetics: "serene, minimal, warm",
          medium: "photograph",
          color_palette: ["#3D3A44", "#55453D"],
        },
        compositional_deconstruction: {
          background: "Quiet twilight horizon.",
          elements: [{ type: "obj", bbox: [345, 490, 420, 1000], desc: elementDesc }],
        },
      });

    const entries = buildCaptionVocabulary([
      captioned("a.png", makeIdeogram("Calm mountain lake.", "Bright setting sun.")),
      captioned("b.png", makeIdeogram("Quiet mountain valley.", "Golden sunrise glow.")),
    ]);
    const allLabels = labels(entries);
    const tagLabels = entries.filter((entry) => entry.kind === "tag").map((entry) => entry.label);

    expect(allLabels).toContain("mountain");
    expect(tagLabels).toContain("serene");
    expect(tagLabels).toContain("minimal");
    expect(tagLabels).toContain("warm");
    for (const noise of ["bbox", "obj", "1000", "345", "3d3a44", "55453d", "high", "color"]) {
      expect(allLabels).not.toContain(noise);
    }
    expect(tagLabels.some((tag) => tag.includes('"') || tag.includes("bbox"))).toBe(false);
  });
});
