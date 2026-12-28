import { optionalThumbnailUrl } from "@/entities/asset/api/media";
import { captionLength } from "@/entities/asset/model/captionLength";
import { isAudio } from "@/entities/asset/model/itemKind";
import { hasQualityFindings } from "@/entities/asset/model/quality";
import { mediaCacheKey } from "@/entities/asset/model/thumbnail";
import { formatCount } from "@/shared/lib/format";
import type { GalleryItem } from "@/shared/types";
import type { StripTick, StripTone } from "@/shared/ui/Strip";

const STRIP_THUMB_WIDTH = 160;
const FULL_CAPTION_CHARS = 420;
const MIN_HEIGHT = 0.22;

export function galleryItemStripTone(item: GalleryItem): StripTone {
  if (item.review.has_issue_file || hasQualityFindings(item) || item.review.has_duplicate_file) {
    return "attn";
  }
  if (item.candidate.has_candidate) {
    return "cand";
  }
  if (!item.caption.has_description) {
    return "none";
  }
  return "ok";
}

function stripDetail(item: GalleryItem): string {
  const parts: string[] = [];
  if (item.caption.description) {
    parts.push(`${formatCount(captionLength(item))} characters`);
  } else {
    parts.push(item.caption.status === "empty" ? "Empty caption" : "No caption");
  }
  if (item.review.has_issue_file) parts.push("Caption issue");
  else if (hasQualityFindings(item)) parts.push("Quality finding");
  else if (item.review.has_duplicate_file) parts.push("Duplicate");
  else if (item.candidate.has_candidate) parts.push("Candidate");
  return parts.join(" · ");
}

/** Maps a gallery file to a folder strip tick: height is caption length, color is state. */
export function galleryItemToStripTick(item: GalleryItem): StripTick {
  const tone = galleryItemStripTone(item);
  const length = captionLength(item);
  // The root spreads the many short captions apart, where a plain share would press them flat.
  const height =
    length > 0 ? Math.min(1, Math.max(MIN_HEIGHT, Math.sqrt(length / FULL_CAPTION_CHARS))) : 0;

  return {
    height,
    tone,
    name: item.file.name,
    detail: stripDetail(item),
    thumbnailUrl: isAudio(item)
      ? undefined
      : optionalThumbnailUrl(
          item.file.path,
          STRIP_THUMB_WIDTH,
          mediaCacheKey(item.file.modified_at, item.file.size),
        ),
  };
}
