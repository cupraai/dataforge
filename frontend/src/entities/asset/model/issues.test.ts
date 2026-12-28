import { describe, expect, it } from "vite-plus/test";
import { mediaItem, type MediaItemOverrides } from "@/test/fixtures";
import type { GalleryItem } from "@/shared/types";
import { countResolvableIssues, flaggedCaptionPhrases, listResolvableIssueItems } from "./issues";

function item(overrides: MediaItemOverrides = {}): GalleryItem {
  return mediaItem(overrides.file?.name ?? "photo.png", "C:\\Photos", {
    ...overrides,
    caption: {
      description: "A caption",
      has_description: true,
      has_caption_file: true,
      status: "text",
      ...overrides.caption,
    },
    review: {
      issue_fixes: ['Replace "a blue lake" with "a snow-covered mountain peak".'],
      has_issue_file: true,
      ...overrides.review,
    },
  });
}

describe("listResolvableIssueItems", () => {
  it("includes every media type with an issue file", () => {
    const items = [
      item(),
      item({ file: { name: "clip.mp4", path: "C:\\Photos\\clip.mp4", media_type: "video" } }),
      item({ file: { name: "loop.gif", path: "C:\\Photos\\loop.gif", media_type: "gif" } }),
      item({ file: { name: "plain.png" }, review: { has_issue_file: false, issue_fixes: [] } }),
    ];

    expect(listResolvableIssueItems(items)).toHaveLength(3);
    expect(countResolvableIssues(items)).toBe(3);
  });
});

describe("flaggedCaptionPhrases", () => {
  it("takes the flagged wording only, never the suggested replacement", () => {
    expect(flaggedCaptionPhrases(['Replace "a blue car" with "a red car".'])).toEqual([
      "a blue car",
    ]);
  });

  it("reads typographic quotes the model used instead of straight ones", () => {
    expect(flaggedCaptionPhrases(["Remove “parked at the curb” - the car is moving."])).toEqual([
      "parked at the curb",
    ]);
  });

  it("contributes nothing for a fix about something the caption omits", () => {
    expect(flaggedCaptionPhrases(["The caption does not mention the rain."])).toEqual([]);
  });

  it("collapses phrases repeated across fixes", () => {
    expect(
      flaggedCaptionPhrases([
        'Replace "a blue car" with "a red car".',
        'The phrase "A Blue Car" also contradicts the image.',
      ]),
    ).toEqual(["a blue car"]);
  });
});
