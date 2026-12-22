import { optionalThumbnailUrl } from "@/features/gallery/api/media";
import { isAudio } from "@/features/gallery/lib/itemKind";
import { hasQualityFindings, worstQualitySeverity } from "@/features/gallery/lib/quality";
import { mediaCacheKey } from "@/features/gallery/lib/thumbnail";
import { formatCount } from "@/shared/lib/format";
import { captionPreviewText } from "@/shared/lib/ideogramCaption";
import type { GalleryItem } from "@/shared/types";
import type { StripTick, StripTone } from "@/shared/ui/Strip";

const STRIP_THUMB_WIDTH = 160;
const FULL_CAPTION_CHARS = 420;

export function galleryItemStripTone(item: GalleryItem): StripTone {
  if (hasQualityFindings(item) && worstQualitySeverity(item.quality_findings) === "error") {
    return "bad";
  }
  if (item.has_issue_file || hasQualityFindings(item) || item.has_duplicate_file) {
    return "attn";
  }
  if (item.has_candidate) {
    return "cand";
  }
  if (!item.has_description) {
    return "none";
  }
  return "ok";
}

function stripDetail(item: GalleryItem): string {
  const parts: string[] = [];
  if (item.description) {
    const chars = captionPreviewText(item.description).length;
    parts.push(`${formatCount(chars)} chars`);
  } else {
    parts.push(item.caption_status === "empty" ? "Empty caption" : "No caption");
  }
  if (item.has_issue_file) parts.push("Caption issue");
  else if (hasQualityFindings(item)) parts.push("Quality finding");
  else if (item.has_duplicate_file) parts.push("Duplicate");
  else if (item.has_candidate) parts.push("Candidate");
  return parts.join(" · ");
}

/** Maps a gallery file to a folder strip tick: height is caption length, color is state. */
export function galleryItemToStripTick(item: GalleryItem): StripTick {
  const tone = galleryItemStripTone(item);
  const length = item.description ? captionPreviewText(item.description).length : 0;
  const height = length > 0 ? Math.min(1, Math.max(0.18, length / FULL_CAPTION_CHARS)) : 0;

  return {
    height,
    tone,
    name: item.name,
    detail: stripDetail(item),
    thumbnailUrl: isAudio(item)
      ? undefined
      : optionalThumbnailUrl(
          item.path,
          STRIP_THUMB_WIDTH,
          mediaCacheKey(item.modified_at, item.size),
        ),
  };
}
