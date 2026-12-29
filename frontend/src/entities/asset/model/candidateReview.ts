import { isVideo } from "@/entities/asset/model/itemKind";
import type { GalleryItem } from "@/shared/types";

/** Paired by the source's `candidate_name`. A gone source stays null, or staging fills silently. */
export interface CandidateReviewEntry {
  path: string;
  name: string;
  source: GalleryItem | null;
  candidate: GalleryItem;
}

export function isOrphanedCandidate(entry: CandidateReviewEntry): boolean {
  return entry.source === null;
}

/** Either side being a clip. Each pane still picks its own element: a GIF needs an <img>. */
export function isVideoEntry(entry: CandidateReviewEntry): boolean {
  return isVideo(entry.candidate) || (entry.source !== null && isVideo(entry.source));
}

export function isCandidateItem(item: GalleryItem): boolean {
  return item.candidate.has_candidate;
}

export function countCandidates(items: GalleryItem[]): number {
  let count = 0;
  for (const item of items) {
    if (isCandidateItem(item)) count += 1;
  }
  return count;
}

export function buildCandidateReviewQueue(
  folderPath: string,
  items: readonly GalleryItem[],
  candidates: readonly GalleryItem[],
): CandidateReviewEntry[] {
  const byCandidateName = new Map(
    items.flatMap((item) => (item.candidate.name ? [[item.candidate.name, item] as const] : [])),
  );
  const separator = folderPath.includes("/") && !folderPath.includes("\\") ? "/" : "\\";

  return candidates.map((candidate) => {
    const source = byCandidateName.get(candidate.file.name) ?? null;
    return {
      // The settle endpoints are keyed by the dataset image, never by what sits in staging.
      path: source?.file.path ?? `${folderPath}${separator}${candidate.file.name}`,
      name: source?.file.name ?? candidate.file.name,
      source,
      candidate,
    };
  });
}

/** Shared pane aspect from the candidate (loaded size wins), or one zoom shows two crops. */
export function candidateStageAspect(
  entry: CandidateReviewEntry,
  loaded: { width: number; height: number } | null,
): number {
  const width = loaded?.width ?? entry.candidate.file.width ?? 0;
  const height = loaded?.height ?? entry.candidate.file.height ?? 0;
  if (width <= 0 || height <= 0) return 1;
  return width / height;
}

export const DIFFERENCE_BANDS: readonly { max: number; label: string }[] = [
  { max: 5, label: "composition kept" },
  { max: 12, label: "noticeably changed" },
  { max: Infinity, label: "reframed" },
];

export function differenceLabel(percent: number): string {
  const band = DIFFERENCE_BANDS.find((entry) => percent < entry.max);
  // Last band is unbounded, so this only fires on NaN.
  return band?.label ?? DIFFERENCE_BANDS[DIFFERENCE_BANDS.length - 1].label;
}

export function resolutionGain(entry: CandidateReviewEntry): number | null {
  const source = entry.source;
  if (!source?.file.width || !source.file.height) return null;
  if (!entry.candidate.file.width || !entry.candidate.file.height) return null;

  const before = source.file.width * source.file.height;
  if (before <= 0) return null;

  return (entry.candidate.file.width * entry.candidate.file.height) / before;
}

function formatScaleFactor(value: number): string {
  if (value < 1) return value.toFixed(2).replace(/0$/, "");
  return value.toFixed(1);
}

/** Disambiguates uniform linear scale from pixel-area change (e.g. "2.0× (4.0× pixels)"). */
export function formatResolutionGain(entry: CandidateReviewEntry): string | null {
  const source = entry.source;
  if (!source?.file.width || !source.file.height) return null;
  if (!entry.candidate.file.width || !entry.candidate.file.height) return null;

  const areaGain = resolutionGain(entry);
  if (areaGain === null || Math.abs(areaGain - 1) <= 0.05) return null;

  const widthRatio = entry.candidate.file.width / source.file.width;
  const heightRatio = entry.candidate.file.height / source.file.height;
  const maxRatio = Math.max(widthRatio, heightRatio);
  const areaText = `${formatScaleFactor(areaGain)}× pixels`;

  if (maxRatio > 0 && Math.abs(widthRatio - heightRatio) / maxRatio <= 0.02) {
    const linearRatio = (widthRatio + heightRatio) / 2;
    return `${formatScaleFactor(linearRatio)}× (${areaText})`;
  }
  return areaText;
}
