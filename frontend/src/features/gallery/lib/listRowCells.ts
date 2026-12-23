import { isGif } from "@/features/gallery/lib/itemKind";
import { hasQualityFindings, qualitySummary } from "@/features/gallery/lib/quality";
import { isStarred } from "@/features/starred/lib/starPatch";
import {
  iconFileImage,
  iconCopyCheck,
  iconMessageSquareWarning,
  iconPencil,
  iconOctagonAlert,
  iconSquareSplitHorizontal,
  iconStamp,
  iconStar,
  type AppIcon,
} from "@/shared/icons";
import { durationSeconds } from "@/shared/lib/format";
import type { GalleryItem } from "@/shared/types";

export interface RowMarker {
  key: string;
  icon: AppIcon;
  label: string;
  variant: string;
}

export function rowMarkers(item: GalleryItem): RowMarker[] {
  const markers: RowMarker[] = [];

  if (isStarred(item)) {
    markers.push({ key: "starred", icon: iconStar, label: "Starred", variant: "starred" });
  }
  if (isGif(item)) {
    markers.push({ key: "gif", icon: iconFileImage, label: "GIF", variant: "gif" });
  }
  if (item.has_backup) {
    markers.push({ key: "edited", icon: iconPencil, label: "Edited", variant: "edited" });
  }
  if (item.has_watermarked_copy) {
    markers.push({
      key: "watermarked",
      icon: iconStamp,
      label: "Watermarked",
      variant: "watermarked",
    });
  }
  if (item.has_issue_file) {
    markers.push({
      key: "issue",
      icon: iconMessageSquareWarning,
      label: "Caption issue",
      variant: "issue",
    });
  }
  if (item.has_duplicate_file) {
    markers.push({
      key: "duplicate",
      icon: iconCopyCheck,
      label: "Duplicate",
      variant: "duplicate",
    });
  }
  if (hasQualityFindings(item)) {
    markers.push({
      key: "quality",
      icon: iconOctagonAlert,
      label: `Quality: ${qualitySummary(item.quality_findings)}`,
      variant: "quality",
    });
  }
  if (item.has_candidate) {
    markers.push({
      key: "candidate",
      icon: iconSquareSplitHorizontal,
      label: "Candidate",
      variant: "candidate",
    });
  }

  return markers;
}

/** Whether the list needs its Duration column. */
export function hasDurations(items: readonly GalleryItem[]): boolean {
  return items.some((item) => durationSeconds(item.duration) !== null);
}
