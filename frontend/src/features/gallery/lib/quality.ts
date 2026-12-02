import { QUALITY_CHECK_LABELS } from "@/shared/constants";
import type { GalleryItem, QualityFinding, QualitySeverity } from "@/shared/types";

export function hasQualityFindings(item: GalleryItem): boolean {
  return item.quality_findings.length > 0;
}

export function listQualityItems(items: readonly GalleryItem[]): GalleryItem[] {
  return items.filter(hasQualityFindings);
}

export function countQualityFindings(items: readonly GalleryItem[]): number {
  let count = 0;
  for (const item of items) if (hasQualityFindings(item)) count += 1;
  return count;
}

export function qualityCheckLabel(finding: QualityFinding): string {
  return QUALITY_CHECK_LABELS[finding.check];
}

/** `error` when any finding is one: the file will not train, or trains a defect. */
export function worstQualitySeverity(findings: readonly QualityFinding[]): QualitySeverity {
  return findings.some((finding) => finding.severity === "error") ? "error" : "warning";
}

/** The one finding's name, else a count; the card and the details bar both show this. */
export function qualitySummary(findings: readonly QualityFinding[]): string {
  if (findings.length === 1) return qualityCheckLabel(findings[0]);
  return `${findings.length} findings`;
}
