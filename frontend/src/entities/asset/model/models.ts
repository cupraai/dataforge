import { isModel } from "@/entities/asset/model/itemKind";
import type { GalleryItem } from "@/shared/types";

/** Media for the gallery grid, model files for their own section; the listing carries both. */
export function splitModels(items: readonly GalleryItem[]): {
  media: GalleryItem[];
  models: GalleryItem[];
} {
  const media: GalleryItem[] = [];
  const models: GalleryItem[] = [];
  for (const item of items) (isModel(item.file) ? models : media).push(item);
  return { media, models };
}
