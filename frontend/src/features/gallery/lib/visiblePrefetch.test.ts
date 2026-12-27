import { fireEvent, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { ThumbnailProvider } from "@/entities/asset/thumbnails/ThumbnailProvider";
import { useThumbnailRuntime } from "@/entities/asset/thumbnails/thumbnailContext";
import { installThumbnailImages } from "@/test/thumbnailImages";
import { collectGalleryPreviewTargets, useGalleryItemPrefetch } from "./visiblePrefetch";
import type { ThumbnailStore } from "@/entities/asset/thumbnails/thumbnailStore";
import type { GalleryItem } from "@/shared/types";

const rows = Array.from({ length: 8 }, (_, i) => [
  { path: `C:\\Photos\\frame-${i}.jpg`, size: i, media_type: "image" } as GalleryItem,
]);

describe("gallery prefetch targets", () => {
  it("keeps the existing one-row-before and three-rows-after range", () => {
    const targets = collectGalleryPreviewTargets((i) => rows[i], rows.length, [
      { index: 2 },
      { index: 3 },
    ]);
    expect(targets).toHaveLength(6);
    expect(targets.map((target) => target.priority)).toEqual([
      "prefetch",
      "visible",
      "visible",
      "prefetch",
      "prefetch",
      "prefetch",
    ]);
    expect(targets[0].url).toContain("frame-1.jpg");
    expect(targets[0].fallbackUrl).toContain("/api/media?");
  });
  it("never falls back to the raw file for video or audio", () => {
    const motionRows = [
      [{ path: "C:\\Photos\\clip.mp4", size: 1, media_type: "video" } as GalleryItem],
      [{ path: "C:\\Photos\\voice.wav", size: 1, media_type: "audio" } as GalleryItem],
    ];
    const targets = collectGalleryPreviewTargets((i) => motionRows[i], motionRows.length, [
      { index: 0 },
      { index: 1 },
    ]);
    expect(targets.map((target) => target.fallbackUrl)).toEqual([undefined, undefined]);
  });

  it("bounds masonry neighbors at the folder edges", () => {
    const targets = collectGalleryPreviewTargets(
      (i) => rows[i],
      rows.length,
      [{ index: 0 }, { index: 1 }],
      { before: 3, after: 9 },
    );
    expect(targets).toHaveLength(8);
  });
  it("returns no demands for an empty virtual range", () => {
    expect(collectGalleryPreviewTargets((i) => rows[i], rows.length, [])).toEqual([]);
  });

  it("marks overscan rows as prefetch when a narrower visible range is provided", () => {
    // Mounted virtual rows 1..5 include overscan rows 1, 2, 5; only rows 3..4 are on screen.
    const targets = collectGalleryPreviewTargets(
      (i) => rows[i],
      rows.length,
      [{ index: 1 }, { index: 5 }],
      { before: 1, after: 1 },
      0,
      { min: 3, max: 4 },
    );
    expect(targets.map((target) => target.priority)).toEqual([
      "prefetch", // 0 (neighbor before)
      "prefetch", // 1 (overscan)
      "prefetch", // 2 (overscan)
      "visible", // 3 (in viewport)
      "visible", // 4 (in viewport)
      "prefetch", // 5 (overscan)
      "prefetch", // 6 (neighbor after)
    ]);
  });
});

describe("gallery prefetch while scrolling", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("counts a scroll before the rows it reveals ask for their thumbnails", () => {
    const loads = installThumbnailImages();
    const element = document.createElement("div");
    let store: ThumbnailStore | undefined;
    // Registered first, like the virtualizer's: its synchronous re-render mounts the new rows.
    element.addEventListener("scroll", () => {
      store?.setDemand(
        {},
        Array.from({ length: 12 }, (_, i) => ({ url: `/row-${i}.jpg`, priority: "visible" })),
      );
    });
    renderHook(
      () => {
        store = useThumbnailRuntime().store;
        useGalleryItemPrefetch(element, [], null);
      },
      { wrapper: ThumbnailProvider },
    );

    fireEvent.scroll(element);

    // The store starts at most eight new loads while the gallery scrolls.
    expect(loads.images).toHaveLength(8);
  });
});
