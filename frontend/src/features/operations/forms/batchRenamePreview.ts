import { AUDIO_EXTENSIONS } from "@/shared/constants";
import type { GalleryItem } from "@/shared/types";

function isAudioOrModel(item: GalleryItem): boolean {
  const lower = item.name.toLowerCase();
  return (
    item.media_type === "audio" ||
    item.media_type === "model" ||
    AUDIO_EXTENSIONS.some((ext) => lower.endsWith(ext))
  );
}

function fileSuffix(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot).toLowerCase() : "";
}

/** Sorts media the same way backend `batch_rename.py` sequences them. */
export function renamePreviewOrder(items: readonly GalleryItem[]): GalleryItem[] {
  return items
    .filter((item) => !isAudioOrModel(item))
    .slice()
    .sort((a, b) => {
      const timeA = a.modified_at ? Date.parse(a.modified_at) : 0;
      const timeB = b.modified_at ? Date.parse(b.modified_at) : 0;
      if (timeA !== timeB) return timeA - timeB;
      return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    });
}

export function formatRenameTarget(
  stem: string,
  startNumber: number,
  index: number,
  total: number,
  originalName: string,
): string {
  const safeStem = stem.trim() || "mountain";
  const lastNumber = Math.max(startNumber + Math.max(total - 1, 0), startNumber);
  const digits = Math.max(3, String(lastNumber).length);
  const num = String(startNumber + index).padStart(digits, "0");
  return `${safeStem}_${num}${fileSuffix(originalName)}`;
}
