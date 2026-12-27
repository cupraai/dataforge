import { galleryItemThumbnailPreviewUrl } from "@/features/gallery/lib/thumbnail";
import type { GalleryItem } from "@/shared/types";

/** The picture a JSON caption describes. */
export interface CaptionPicture {
  url: string;
  /** Width over height. */
  aspect: number;
}

/** The still picture whose boxes a JSON caption holds; `null` for video, sound and unread sizes. */
export function captionPictureOf(item: GalleryItem): CaptionPicture | null {
  if (item.media_type !== "image" || !item.width || !item.height) return null;
  return { url: galleryItemThumbnailPreviewUrl(item), aspect: item.width / item.height };
}
