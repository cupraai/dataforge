import { renderWithThumbnails as render } from "@/test/renderWithThumbnails";
import { describe, expect, it, vi } from "vite-plus/test";
import { GALLERY_LIST_ROW_PX } from "@/entities/folder/layout";
import type { GalleryItem } from "@/shared/types";
import { HOME_PATH, mediaItem } from "@/test/fixtures";
import { withGallerySelection } from "@/test/gallerySelection";
import { GalleryUniformGrid } from "./GalleryUniformGrid";

// The suite-wide mock skips the sizing callbacks this file exists to check.
vi.unmock("@tanstack/react-virtual");

/** The height the virtualized list reserves for its items. */
function reservedHeight(items: GalleryItem[]): string | undefined {
  const { container } = render(
    withGallerySelection(
      <GalleryUniformGrid
        items={items}
        onSelect={vi.fn<(path: string) => void>()}
        captionPreview
      />,
    ),
  );
  return container.querySelector<HTMLElement>(".gallery-virtual__inner")?.style.height;
}

describe("GalleryUniformGrid", () => {
  it("reserves exact 48px row heights for every list row", () => {
    const items = [
      mediaItem("sunset.png", HOME_PATH, { caption: { description: "Golden hour" } }),
      mediaItem("beach.jpg", HOME_PATH, { caption: { description: null } }),
      mediaItem("waves.mp4", HOME_PATH, { caption: { description: "Ocean surf" } }),
    ];

    expect(reservedHeight(items)).toBe(`${items.length * GALLERY_LIST_ROW_PX}px`);
  });

  it("reserves zero height for an empty list", () => {
    expect(reservedHeight([])).toBe("0px");
  });
});
