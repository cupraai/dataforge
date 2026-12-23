import { formatAspectRatio } from "@/features/gallery/lib/aspectRatio";
import { chooseKeeper, type KeeperChoice } from "@/features/gallery/lib/duplicates";
import { cleanFindings, flaggedCaptionPhrases } from "@/features/gallery/lib/issues";
import {
  isEditableAudio,
  isEditableImage,
  isEditableVideo,
  isWebp,
} from "@/features/gallery/lib/itemKind";
import { STAGING_DIR_NAME } from "@/shared/constants";
import {
  formatCount,
  formatDimensions,
  formatDurationPrecise,
  formatFileSize,
  formatMegapixelsPrecise,
  formatModifiedAt,
} from "@/shared/lib/format";
import type { GalleryItem } from "@/shared/types";

export function stagingFolderPath(folderPath: string): string {
  const separator = folderPath.includes("/") && !folderPath.includes("\\") ? "/" : "\\";
  return `${folderPath}${separator}${STAGING_DIR_NAME}`;
}

export function countWords(text: string | null | undefined): number {
  const trimmed = text?.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function formatWordCount(text: string | null | undefined): string {
  const words = countWords(text);
  if (words === 0) return "None";
  return `${formatCount(words)} ${words === 1 ? "word" : "words"}`;
}

export function pluralize(count: number, one: string, many = `${one}s`): string {
  return `${formatCount(count)} ${count === 1 ? one : many}`;
}

export function formatFileSubtitle(
  item: GalleryItem,
  resolution?: { width: number; height: number } | null,
): string {
  const width = resolution?.width ?? item.width;
  const height = resolution?.height ?? item.height;
  const parts = [
    width && height ? formatDimensions(width, height) : null,
    formatDurationPrecise(item.duration) || null,
    item.size != null ? formatFileSize(item.size) : null,
  ].filter(Boolean);
  return parts.join(" · ");
}

export function buildFileFacts(
  item: GalleryItem,
  resolution?: { width: number; height: number } | null,
): Array<[string, string]> {
  const width = resolution?.width ?? item.width;
  const height = resolution?.height ?? item.height;
  const rows: Array<[string, string]> = [];
  if (width && height) {
    rows.push(["Dimensions", formatDimensions(width, height)]);
    const aspect = formatAspectRatio(width, height);
    if (aspect) rows.push(["Aspect ratio", aspect]);
    rows.push(["Megapixels", formatMegapixelsPrecise(width, height)]);
  }
  const duration = formatDurationPrecise(item.duration);
  if (duration) rows.push(["Duration", duration]);
  if (item.size != null) rows.push(["File size", formatFileSize(item.size)]);
  const modified = item.modified_at ? formatModifiedAt(item.modified_at) : null;
  if (modified) rows.push(["Modified", modified]);
  return rows;
}

export interface ReviewIssueFinding {
  id: string;
  source: "rule" | "verify";
  phrase: string | null;
  text: string;
  stale: boolean;
}

const LEADING_QUOTED_PREFIX = /^["“”„‟]([^"“”„‟]+)["“”„‟]\s*(?:[—–-]|[:;])\s*/;

/** Extracts rule and verify findings with optional quoted phrase headings for the Review panel. */
export function buildReviewIssueFindings(item: GalleryItem): ReviewIssueFinding[] {
  const fixes = cleanFindings(item.issue_fixes);
  const ruleHits = cleanFindings(item.rule_findings);
  const verifyStale =
    item.issue_fixes_revision != null && item.issue_fixes_revision !== item.caption_revision;
  const ruleStale =
    item.rule_findings_revision != null && item.rule_findings_revision !== item.caption_revision;

  const toFinding = (
    text: string,
    index: number,
    source: "rule" | "verify",
    stale: boolean,
  ): ReviewIssueFinding => {
    const [phrase] = flaggedCaptionPhrases([text]);
    const heading = phrase && phrase.length < 60 ? phrase : null;
    const body =
      heading && LEADING_QUOTED_PREFIX.test(text)
        ? text.replace(LEADING_QUOTED_PREFIX, "").trim() || text
        : text;
    return {
      id: `${source}-${index}-${text}`,
      source,
      phrase: heading,
      text: body,
      stale,
    };
  };

  return [
    ...fixes.map((text, index) => toFinding(text, index, "verify", verifyStale)),
    ...ruleHits.map((text, index) => toFinding(text, index, "rule", ruleStale)),
  ];
}

export function issueSubtitle(item: GalleryItem): string {
  const total = cleanFindings(item.issue_fixes).length + cleanFindings(item.rule_findings).length;
  return total > 0 ? pluralize(total, "issue") : "Caption issue";
}

function pixelCount(item: GalleryItem): number {
  return (item.width ?? 0) * (item.height ?? 0);
}

/** Sorts duplicate members largest-first, matching chooseKeeper's ranking so #1 is the default. */
export function sortDuplicateMembers(members: readonly GalleryItem[]): {
  sorted: GalleryItem[];
  suggestion: KeeperChoice | null;
} {
  const sorted = [...members].sort((left, right) => {
    const byPixels = pixelCount(right) - pixelCount(left);
    if (byPixels !== 0) return byPixels;
    const bySize = (right.size ?? 0) - (left.size ?? 0);
    if (bySize !== 0) return bySize;
    const byCaption = Number(right.has_description) - Number(left.has_description);
    if (byCaption !== 0) return byCaption;
    return left.name.localeCompare(right.name, "en");
  });
  return { sorted, suggestion: chooseKeeper(sorted) };
}

export function isEditableQualityItem(item: GalleryItem): boolean {
  const animatedWebp =
    isWebp(item) && item.quality_findings.some((finding) => finding.check === "animated");
  return isEditableVideo(item) || isEditableAudio(item) || (isEditableImage(item) && !animatedWebp);
}

/** Compact label for the suggested duplicate keeper card (e.g. "Largest"). */
export const DUPLICATE_SUGGESTION_TAG: Record<KeeperChoice["reason"], string> = {
  resolution: "Largest",
  size: "Largest file",
  caption: "Captioned",
  name: "First",
};
