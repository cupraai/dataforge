import { StrictMode, type ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import { mediaItem } from "@/test/fixtures";
import type { GalleryItem } from "@/shared/types";
import { galleryItemOpenOutcome, useGalleryItemDialog } from "./useGalleryItemDialog";

function item(name: string): GalleryItem {
  return mediaItem(name, "C:\\Photos");
}

/** The grid sorts before it opens the dialog, so navigation order is display order. */
const images = [item("beach.jpg"), item("sunset.png"), item("waves.mp4")];

function wrapper({ children }: { children: ReactNode }) {
  return <StrictMode>{children}</StrictMode>;
}

function renderDialog() {
  return renderHook(() => useGalleryItemDialog(images, images), { wrapper });
}

describe("useGalleryItemDialog", () => {
  // The listing guard would take an unknown path for a just-deleted item and open a neighbour.
  it("opens nothing for a path the listing does not show", () => {
    const visible = images.slice(1);
    const { result } = renderHook(() => useGalleryItemDialog(images, visible), { wrapper });

    act(() => result.current.openGalleryItem("C:\\Photos\\gone.png"));
    expect(result.current.selectedPath).toBeNull();

    act(() => result.current.openGalleryItem(images[0].file.path));
    expect(result.current.selectedPath).toBeNull();
    expect(galleryItemOpenOutcome(images, visible, images[0].file.path)).toBe("hidden");
    expect(galleryItemOpenOutcome(images, visible, "C:\\Photos\\gone.png")).toBe("missing");
    expect(galleryItemOpenOutcome(images, visible, images[1].file.path)).toBe("opened");
  });

  it("jumps straight to an index in the navigation list", () => {
    const { result } = renderDialog();

    act(() => result.current.openGalleryItem(images[0].file.path));
    act(() => result.current.goToIndex(2));
    expect(result.current.selectedPath).toBe(images[2].file.path);

    act(() => result.current.goToIndex(images.length));
    expect(result.current.selectedPath).toBe(images[2].file.path);
  });

  it("keeps dialogItems stable when opening another item from the same listing", () => {
    const { result } = renderDialog();

    act(() => result.current.openGalleryItem(images[0].file.path));
    const firstItems = result.current.dialogItems;

    act(() => result.current.openGalleryItem(images[2].file.path));
    expect(result.current.selectedPath).toBe(images[2].file.path);
    expect(result.current.dialogItems).toBe(firstItems);
  });

  it("hands the slot to whichever item slides into the removed one's index", () => {
    const { result } = renderDialog();

    act(() => result.current.openGalleryItem(images[1].file.path));
    expect(result.current.selectedIndex).toBe(1);

    act(() => result.current.removeGalleryItem(images[1].file.path));

    // Not the alphabetical neighbour — the item now occupying index 1.
    expect(result.current.selectedPath).toBe(images[2].file.path);
    expect(result.current.dialogItems.map((entry) => entry.file.name)).toEqual([
      "beach.jpg",
      "waves.mp4",
    ]);
  });

  it("clamps to the last item when the removed one was at the end", () => {
    const { result } = renderDialog();

    act(() => result.current.openGalleryItem(images[2].file.path));
    act(() => result.current.removeGalleryItem(images[2].file.path));

    expect(result.current.selectedPath).toBe(images[1].file.path);
  });

  it("leaves an untouched selection where it is", () => {
    const { result } = renderDialog();

    act(() => result.current.openGalleryItem(images[2].file.path));
    act(() => result.current.removeGalleryItem(images[0].file.path));

    expect(result.current.selectedPath).toBe(images[2].file.path);
    expect(result.current.dialogItems).toHaveLength(2);
  });

  it("follows a renamed item in place once the listing carries the new name", () => {
    const renamed: GalleryItem = {
      ...images[1],
      file: { ...images[1].file, name: "dusk.png", path: "C:\\Photos\\dusk.png" },
    };
    const { result, rerender } = renderHook(({ list }) => useGalleryItemDialog(list, list), {
      initialProps: { list: images },
      wrapper,
    });

    act(() => result.current.openGalleryItem(images[1].file.path));
    // One batch, as the gallery session does it: the listing never lacks the open item.
    act(() => {
      result.current.renameGalleryItem(images[1].file.path, renamed.file.path);
      rerender({ list: [images[0], renamed, images[2]] });
    });

    expect(result.current.selectedPath).toBe(renamed.file.path);
    expect(result.current.selectedIndex).toBe(1);
    expect(result.current.dialogItems.map((entry) => entry.file.name)).toEqual([
      "beach.jpg",
      "dusk.png",
      "waves.mp4",
    ]);
  });

  it("leaves the selection alone when a different item is renamed", () => {
    const { result } = renderDialog();

    act(() => result.current.openGalleryItem(images[2].file.path));
    act(() => result.current.renameGalleryItem(images[0].file.path, "C:\\Photos\\shore.jpg"));

    expect(result.current.selectedPath).toBe(images[2].file.path);
  });

  it("moves to the next item when the listing drops the open item before the delete returns", () => {
    const { result, rerender } = renderHook(({ list }) => useGalleryItemDialog(list, list), {
      initialProps: { list: images },
      wrapper,
    });

    act(() => result.current.openGalleryItem(images[1].file.path));
    // A folder push can land while the delete request is still in flight.
    act(() => rerender({ list: [images[0], images[2]] }));

    expect(result.current.selectedPath).toBe(images[2].file.path);

    act(() => result.current.removeGalleryItem(images[1].file.path));

    expect(result.current.selectedPath).toBe(images[2].file.path);
    expect(result.current.selectedIndex).toBe(1);
  });

  it("skips items already gone from the listing when removing several at once", () => {
    const { result, rerender } = renderHook(({ list }) => useGalleryItemDialog(list, list), {
      initialProps: { list: images },
      wrapper,
    });

    act(() => result.current.openGalleryItem(images[0].file.path));
    act(() => {
      result.current.removeGalleryItem(images[0].file.path);
      result.current.removeGalleryItem(images[1].file.path);
      rerender({ list: [images[2]] });
    });

    expect(result.current.selectedPath).toBe(images[2].file.path);
  });

  it("closes the dialog once the last item is removed", () => {
    const { result } = renderHook(() => useGalleryItemDialog([images[0]], [images[0]]), {
      wrapper,
    });

    act(() => result.current.openGalleryItem(images[0].file.path));
    act(() => result.current.removeGalleryItem(images[0].file.path));

    expect(result.current.selectedPath).toBeNull();
    expect(result.current.selectedIndex).toBe(-1);
  });
});
