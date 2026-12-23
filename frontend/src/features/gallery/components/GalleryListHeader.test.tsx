import { describe, expect, it, vi } from "vite-plus/test";
import { homeFolder } from "@/test/fixtures";
import { renderWithThumbnails as render } from "@/test/renderWithThumbnails";
import { GalleryListHeader } from "./GalleryListHeader";
import { GalleryListRow } from "./GalleryListRow";

describe("GalleryListHeader", () => {
  it.each([false, true])(
    "has one heading per row cell, so each sits over its column (with durations: %s)",
    (timed) => {
      const { container } = render(
        <>
          <GalleryListHeader timed={timed} />
          <GalleryListRow
            item={homeFolder.items[0]}
            onSelect={vi.fn<(path: string) => void>()}
            timed={timed}
          />
        </>,
      );

      const header = container.querySelector(".gallery-list-header");
      expect(header).toHaveTextContent(
        timed
          ? /Name.*Caption.*Characters.*Dimensions.*Duration.*File size.*Modified/
          : /Name.*Caption.*Characters.*Dimensions.*File size.*Modified/,
      );
      expect(header?.childElementCount).toBe(
        container.querySelector(".gallery-list-row")?.childElementCount,
      );
    },
  );
});
