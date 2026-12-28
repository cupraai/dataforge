import { captionPreviewText } from "@/entities/caption/ideogramCaption";
import type { GalleryItem } from "@/shared/types";

// Sorting asks for the same file again and again, and a JSON caption has to be parsed each time.
const lengths = new WeakMap<GalleryItem, number>();

/** Characters of a caption; a JSON caption counts its description, not its code. 0 without one. */
export function captionLength(item: GalleryItem): number {
  if (!item.caption.description) return 0;
  let length = lengths.get(item);
  if (length === undefined) {
    length = captionPreviewText(item.caption.description).length;
    lengths.set(item, length);
  }
  return length;
}
