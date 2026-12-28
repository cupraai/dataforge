import { isResolvableIssueItem } from "@/entities/asset/model/issues";
import { isCaptionable } from "@/entities/asset/model/itemKind";
import type { GalleryItem } from "@/shared/types";

/** A model file takes no caption, so the jump never stops on one. */
export function isUncaptionedItem(item: GalleryItem): boolean {
  return !item.caption.has_description && isCaptionable(item.file);
}

/** What a review pass has left in view, such as "4 uncaptioned · 2 with issues"; null when done. */
export function reviewProgressLabel(items: readonly GalleryItem[]): string | null {
  let uncaptioned = 0;
  let issues = 0;
  for (const item of items) {
    if (isUncaptionedItem(item)) uncaptioned += 1;
    if (isResolvableIssueItem(item)) issues += 1;
  }
  const parts = [];
  if (uncaptioned > 0) parts.push(`${uncaptioned} uncaptioned`);
  if (issues > 0) parts.push(`${issues} with issues`);
  return parts.length > 0 ? parts.join(" · ") : null;
}

/** The nearest other match, wrapping; -1 when none. The current item never counts. */
export function nextIndexWhere(
  items: readonly GalleryItem[],
  index: number,
  predicate: (item: GalleryItem) => boolean,
  direction: 1 | -1,
): number {
  for (let step = 1; step < items.length; step++) {
    const candidate = (index + direction * step + items.length) % items.length;
    if (predicate(items[candidate])) return candidate;
  }
  return -1;
}
