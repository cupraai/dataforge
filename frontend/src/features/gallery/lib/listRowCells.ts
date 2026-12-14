import { formatAspectRatio } from "@/features/gallery/lib/aspectRatio";
import {
  getRowCaptionDisplay,
  type CaptionStatusVariant,
} from "@/features/gallery/lib/captionStatus";
import { isGif } from "@/features/gallery/lib/itemKind";
import {
  hasQualityFindings,
  qualitySummary,
  worstQualitySeverity,
} from "@/features/gallery/lib/quality";
import { isStarred } from "@/features/starred/lib/starPatch";
import {
  iconFileImage,
  iconCopyCheck,
  iconMessageCheck,
  iconMessageDashed,
  iconMessageWarning,
  iconPencil,
  iconBadgeCheck,
  iconSquareExclamationPoint,
  iconStamp,
  iconStar,
  type AppIcon,
} from "@/shared/icons";
import {
  formatDurationSeconds,
  formatFileSize,
  formatMegapixels,
  formatModifiedAt,
} from "@/shared/lib/format";
import type { GalleryItem } from "@/shared/types";

export interface RowMarker {
  key: string;
  icon: AppIcon;
  label: string;
  variant: string;
}

export interface RowMetaCell {
  key: RowMetaColumn;
  value: string;
}

export type RowMetaColumn = "megapixels" | "aspect-ratio" | "duration" | "size" | "modified";

/** In row order. Short, because a heading wider than its values widens the column. */
export const ROW_META_COLUMN_LABELS: Record<RowMetaColumn, string> = {
  megapixels: "Pixels",
  "aspect-ratio": "Ratio",
  duration: "Length",
  size: "Size",
  modified: "Modified",
};

export const ROW_STATUS_LABEL = "Caption";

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
      icon: iconMessageWarning,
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
    const error = worstQualitySeverity(item.quality_findings) === "error";
    markers.push({
      key: "quality",
      icon: iconBadgeCheck,
      label: `Quality: ${qualitySummary(item.quality_findings)}`,
      variant: error ? "quality-error" : "quality",
    });
  }
  if (item.has_candidate) {
    markers.push({
      key: "candidate",
      icon: iconSquareExclamationPoint,
      label: "Candidate",
      variant: "candidate",
    });
  }

  return markers;
}

/** Missing facts stay empty strings: dropping a cell slides later columns out of line. */
export function rowMetaCells(item: GalleryItem): RowMetaCell[] {
  const modified = item.modified_at ? formatModifiedAt(item.modified_at) : null;
  const { width, height } = item;

  return [
    {
      key: "megapixels",
      value: width && height ? formatMegapixels(width, height) : "",
    },
    {
      key: "aspect-ratio",
      value: width && height ? formatAspectRatio(width, height) : "",
    },
    { key: "duration", value: formatDurationSeconds(item.duration) },
    { key: "size", value: item.size ? formatFileSize(item.size) : "" },
    { key: "modified", value: modified ?? "" },
  ];
}

const ROW_STATUS_ICONS: Record<CaptionStatusVariant, AppIcon> = {
  success: iconMessageCheck,
  warning: iconMessageWarning,
  muted: iconMessageDashed,
};

export interface RowStatus {
  icon: AppIcon;
  label: string;
  variant: CaptionStatusVariant;
}

export function rowStatus(item: GalleryItem): RowStatus {
  const { message, variant } = getRowCaptionDisplay(item);
  return { icon: ROW_STATUS_ICONS[variant], label: message, variant };
}
