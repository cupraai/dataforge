import { getCardCaptionDisplay } from "@/features/gallery/lib/captionStatus";
import { captionPreviewText } from "@/shared/lib/ideogramCaption";
import type { GalleryItem } from "@/shared/types";

const FALLBACK_ASPECT = 4 / 3;
const CARD_MIN_ASPECT = 0.62;
const CARD_MAX_ASPECT = 2.6;
const CHAR_WIDTH_PX = 6.35;

/** Borderless picture-first cards: zero outer border eats into the media width. */
export const CARD_BORDER_PX = 0;

/** Exact CSS heights for the card body below the picture (27px header + 19px per caption line). */
export const LARGE_CARD_BODY_PX = {
  title: 27,
  titleAndPill: 27 + 19,
} as const;

export const LARGE_CARD_CAPTION_LINE_PX = 19;

export interface LargeCardBox {
  media: number;
  body: number;
  captionLines: number;
  total: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function mediaAspectRatio(item: { width?: number | null; height?: number | null }): number {
  const width = item.width ?? 0;
  const height = item.height ?? 0;
  return width > 0 && height > 0 ? width / height : FALLBACK_ASPECT;
}

export function clampedCardAspectRatio(item: {
  width?: number | null;
  height?: number | null;
  media_type?: GalleryItem["media_type"];
}): number {
  if (item.media_type === "audio") return FALLBACK_ASPECT;
  return clamp(mediaAspectRatio(item), CARD_MIN_ASPECT, CARD_MAX_ASPECT);
}

export function galleryColumnCount(
  containerWidth: number,
  targetSize: number,
  gap: number,
): number {
  if (containerWidth <= 0) return 1;
  return Math.max(1, Math.round((containerWidth + gap) / (targetSize + gap)));
}

export function galleryColumnWidth(
  containerWidth: number,
  columnCount: number,
  gap: number,
): number {
  if (columnCount <= 0) return 0;
  return Math.max(0, (containerWidth - gap * (columnCount - 1)) / columnCount);
}

export function largeCardCaptionBodyHeight(captionLines: number): number {
  return LARGE_CARD_BODY_PX.title + captionLines * LARGE_CARD_CAPTION_LINE_PX;
}

/** Estimates rendered lines so short captions do not reserve empty vertical gaps. */
export function largeCardVisibleLines(
  item: GalleryItem,
  columnWidth: number,
  maxLines: number,
): number {
  if (maxLines <= 0) return 0;
  if (item.description) {
    const preview = captionPreviewText(item.description);
    if (!preview) return getCardCaptionDisplay(item) ? 1 : 0;
    const charsPerLine = Math.max(12, columnWidth / CHAR_WIDTH_PX);
    return clamp(Math.ceil(preview.length / charsPerLine + 0.25), 1, maxLines);
  }
  return getCardCaptionDisplay(item) ? 1 : 0;
}

export function largeCardBodyHeight(
  item: GalleryItem,
  maxLines: number,
  columnWidth = 268,
): number {
  const lines = largeCardVisibleLines(item, columnWidth, maxLines);
  return largeCardCaptionBodyHeight(lines);
}

/** `captionLines` 0 hides the caption and its status line. */
export function largeCardBox(
  item: GalleryItem,
  columnWidth: number,
  captionLines: number,
): LargeCardBox {
  const mediaWidth = Math.max(0, columnWidth);
  const media = Math.round(mediaWidth / clampedCardAspectRatio(item));
  const lines = largeCardVisibleLines(item, mediaWidth, captionLines);
  const body = largeCardCaptionBodyHeight(lines);
  return { media, body, captionLines: lines, total: media + body };
}

export function largeCardHeight(
  item: GalleryItem,
  columnWidth: number,
  captionLines: number,
): number {
  return largeCardBox(item, columnWidth, captionLines).total;
}
