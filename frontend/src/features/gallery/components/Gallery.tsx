import type { Ref } from "react";
import { PICTURE_SIZE_DEFAULT } from "@/features/gallery/hooks/usePictureSize";
import { DEFAULT_CARD_OPTIONS, type GalleryCardOptions } from "@/features/gallery/lib/cardOptions";
import { DEFAULT_DISPLAY_MODE } from "@/features/gallery/lib/displayMode";
import type { GalleryScrollHandle } from "@/features/gallery/lib/galleryScrollHandle";
import type { GalleryDisplayMode, GalleryItem } from "@/shared/types";
import { GalleryJustifiedGrid } from "./GalleryJustifiedGrid";
import { GalleryMasonry } from "./GalleryMasonry";
import { GalleryUniformGrid } from "./GalleryUniformGrid";

interface GalleryProps {
  items: GalleryItem[];
  onSelect: (path: string) => void;
  onOpenFocus?: (path: string) => void;
  displayMode?: GalleryDisplayMode;
  cardOptions?: GalleryCardOptions;
  pictureSize?: number;
  scrollHandleRef?: Ref<GalleryScrollHandle>;
  onVisibleRangeChange?: (range: readonly [number, number]) => void;
}

export function Gallery({
  items,
  onSelect,
  onOpenFocus,
  displayMode = DEFAULT_DISPLAY_MODE,
  cardOptions = DEFAULT_CARD_OPTIONS,
  pictureSize = PICTURE_SIZE_DEFAULT,
  scrollHandleRef,
  onVisibleRangeChange,
}: GalleryProps) {
  if (items.length === 0) {
    return null;
  }

  if (displayMode === "large") {
    return (
      <GalleryMasonry
        items={items}
        onSelect={onSelect}
        onOpenFocus={onOpenFocus}
        captionLines={cardOptions.largeCaptionLines}
        showMegapixels={cardOptions.megapixels}
        showAspectRatio={cardOptions.largeAspectRatio}
        badges={cardOptions.badges}
        cardActions={cardOptions.cardActions}
        pictureSize={pictureSize}
        scrollHandleRef={scrollHandleRef}
        onVisibleRangeChange={onVisibleRangeChange}
      />
    );
  }

  if (displayMode === "small") {
    return (
      <GalleryJustifiedGrid
        items={items}
        onSelect={onSelect}
        onOpenFocus={onOpenFocus}
        badges={cardOptions.badges}
        cardActions={cardOptions.cardActions}
        pictureSize={pictureSize}
        scrollHandleRef={scrollHandleRef}
        onVisibleRangeChange={onVisibleRangeChange}
      />
    );
  }

  return (
    <GalleryUniformGrid
      items={items}
      onSelect={onSelect}
      onOpenFocus={onOpenFocus}
      captionPreview={cardOptions.listCaptionPreview}
      scrollHandleRef={scrollHandleRef}
      onVisibleRangeChange={onVisibleRangeChange}
    />
  );
}
