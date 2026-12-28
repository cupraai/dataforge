import { describe, expect, it } from "vite-plus/test";
import { HOME_PATH, mediaItem, type MediaItemOverrides } from "@/test/fixtures";
import type { GalleryItem } from "@/shared/types";
import { rowMarkers } from "./listRowCells";

function item(overrides: MediaItemOverrides = {}): GalleryItem {
  return mediaItem(overrides.file?.name ?? "clip.mp4", HOME_PATH, {
    ...overrides,
    file: {
      media_type: "video",
      size: 2_516_582,
      modified_at: "2026-01-01T00:00:00.000Z",
      ...overrides.file,
    },
  });
}

describe("rowMarkers", () => {
  it("marks a starred file first", () => {
    const markers = rowMarkers(
      item({ file: { starred_at: "2026-01-02T03:04:05+00:00" }, edit: { has_backup: true } }),
    );

    expect(markers.map((marker) => marker.key)).toEqual(["starred", "edited"]);
    expect(markers[0]?.label).toBe("Starred");
  });

  it("includes a marker when a file has a candidate", () => {
    const markers = rowMarkers(
      item({ file: { media_type: "image" }, candidate: { has_candidate: true } }),
    );

    expect(markers.map((marker) => marker.key)).toEqual(["candidate"]);
    expect(markers[0]?.label).toBe("Candidate");
  });

  it("marks quality findings with their summary", () => {
    const soft = { check: "soft", severity: "warning", message: "Soft." } as const;
    const skipped = { check: "trainer_skips", severity: "error", message: "Skipped." } as const;

    const [one] = rowMarkers(item({ review: { quality_findings: [soft] } }));
    const [two] = rowMarkers(item({ review: { quality_findings: [soft, skipped] } }));

    expect(one).toMatchObject({
      key: "quality",
      label: "Quality: Soft or upscaled",
      variant: "quality",
    });
    expect(two).toMatchObject({ label: "Quality: 2 findings", variant: "quality" });
  });

  it("marks an edited image by the original stored beside it", () => {
    const markers = rowMarkers(item({ file: { media_type: "image" }, edit: { has_backup: true } }));

    expect(markers.map((marker) => marker.key)).toEqual(["edited"]);
    expect(markers[0]?.label).toBe("Edited");
  });

  it("marks a file the Watermark job copied", () => {
    const markers = rowMarkers(
      item({ file: { media_type: "image" }, edit: { has_watermarked_copy: true } }),
    );

    expect(markers.map((marker) => marker.key)).toEqual(["watermarked"]);
    expect(markers[0]?.label).toBe("Watermarked");
  });

  it("leaves the media type to the name icon", () => {
    const markers = rowMarkers(item({ edit: { has_backup: true } }));

    expect(markers.map((marker) => marker.key)).toEqual(["edited"]);
  });

  it("leaves an untouched file unmarked", () => {
    expect(rowMarkers(item({ file: { media_type: "image" } }))).toEqual([]);
  });
});
