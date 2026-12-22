import type { GalleryDisplayMode } from "@/shared/types";

export const GALLERY_GAP_X_PX = 18;
export const GALLERY_GAP_Y_PX = 22;
export const GALLERY_GAP_PX = GALLERY_GAP_X_PX;
export const JUSTIFIED_GAP_PX = 6;
export const GALLERY_LIST_ROW_PX = 48;

export interface GalleryModeLayout {
  minColumnWidth: number | null;
  rowEstimate: number;
  captionRowEstimate: number;
  gap: number;
  gapY: number;
  overscan: number;
}

export const GALLERY_MODE_LAYOUT: Record<GalleryDisplayMode, GalleryModeLayout> = {
  large: {
    minColumnWidth: 268,
    rowEstimate: 300,
    captionRowEstimate: 360,
    gap: GALLERY_GAP_X_PX,
    gapY: GALLERY_GAP_Y_PX,
    overscan: 3,
  },
  small: {
    minColumnWidth: 180,
    rowEstimate: 170,
    captionRowEstimate: 170,
    gap: JUSTIFIED_GAP_PX,
    gapY: JUSTIFIED_GAP_PX,
    overscan: 4,
  },
  list: {
    minColumnWidth: null,
    rowEstimate: GALLERY_LIST_ROW_PX,
    captionRowEstimate: GALLERY_LIST_ROW_PX,
    gap: 0,
    gapY: 0,
    overscan: 24,
  },
};

export function galleryLayoutFor(mode: GalleryDisplayMode): GalleryModeLayout {
  return GALLERY_MODE_LAYOUT[mode];
}
