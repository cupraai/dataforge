import { useLayoutEffect, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { PICTURE_SIZE_DEFAULT } from "@/features/gallery/hooks/usePictureSize";
import { galleryColumnCount } from "@/features/gallery/lib/cardGeometry";
import { galleryLayoutFor } from "@/features/gallery/lib/layout";
import type { GalleryDisplayMode } from "@/shared/types";

export function useGalleryColumns(
  containerRef: RefObject<HTMLElement | null>,
  displayMode: GalleryDisplayMode,
  pictureSize = PICTURE_SIZE_DEFAULT,
): { columnCount: number; width: number } {
  const layout = galleryLayoutFor(displayMode);
  const [width, setWidth] = useState(0);

  useLayoutEffect(() => {
    if (layout.minColumnWidth === null) return;

    const element = containerRef.current;
    if (!element) return;

    const update = () => {
      setWidth(element.clientWidth);
    };

    // Inside the layout effect a plain update already lands before paint.
    update();

    // Commit inside the observer, or the old columns paint at the new width for a frame.
    const observer = new ResizeObserver(() => flushSync(update));
    observer.observe(element);
    return () => observer.disconnect();
  }, [containerRef, layout.minColumnWidth]);

  if (layout.minColumnWidth === null) return { columnCount: 1, width: 0 };
  const target =
    displayMode === "large" ? Math.min(pictureSize, width || pictureSize) : pictureSize;
  return {
    columnCount: galleryColumnCount(width, target, layout.gap),
    width,
  };
}
