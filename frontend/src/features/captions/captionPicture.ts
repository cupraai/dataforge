import { galleryItemThumbnailPreviewUrl } from "@/entities/asset/model/thumbnail";
import type { GalleryItem } from "@/shared/types";

/** The picture a JSON caption describes. */
export interface CaptionPicture {
  url: string;
  /** Width over height. */
  aspect: number;
}

/** The still picture whose boxes a JSON caption holds; `null` for video, sound and unread sizes. */
export function captionPictureOf(item: GalleryItem): CaptionPicture | null {
  if (item.file.media_type !== "image" || !item.file.width || !item.file.height) return null;
  return {
    url: galleryItemThumbnailPreviewUrl(item.file),
    aspect: item.file.width / item.file.height,
  };
}
