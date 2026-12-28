import {
  ASPECT_RATIO_BUCKETS,
  OTHER_ASPECT_LABEL,
  aspectRatioLabel,
} from "@/entities/asset/model/aspectRatio";
import { tokenizeCaptionWords } from "@/entities/caption/captionTokens";
import { rangeValue } from "@/entities/folder/query";
import type { GalleryItem } from "@/shared/types";

const TOP_WORD_LIMIT = 32;

export interface StatBucket {
  label: string;
  count: number;
}

export type CreationTimelineGrouping = "day" | "month" | "year";

export interface WordCount {
  word: string;
  count: number;
}

export interface CaptionLengthStats {
  min: number;
  median: number;
  max: number;
}

export interface DatasetStats {
  total: number;
  captioned: number;
  creationTimeline: StatBucket[];
  creationTimelineGrouping: CreationTimelineGrouping;
  unknownCreationDate: number;
  captionLength: CaptionLengthStats | null;
  topWords: WordCount[];
  /** File endings, the most frequent first. */
  formats: StatBucket[];
  aspectRatios: StatBucket[];
}

function median(sorted: number[]): number {
  if (sorted.length === 0) return 0;
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle];
  return Math.round((sorted[middle - 1] + sorted[middle]) / 2);
}

function countAspectRatios(labels: string[]): StatBucket[] {
  const counts = new Map<string, number>();
  for (const label of labels) {
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }

  return [
    ...ASPECT_RATIO_BUCKETS.map((bucket) => ({
      label: bucket.label,
      count: counts.get(bucket.label) ?? 0,
    })),
    { label: OTHER_ASPECT_LABEL, count: counts.get(OTHER_ASPECT_LABEL) ?? 0 },
  ];
}

function fileExtension(name: string): string | null {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return null;
  return name.slice(dot).toLowerCase();
}

function countFormats(media: readonly GalleryItem[]): StatBucket[] {
  const counts = new Map<string, number>();
  for (const item of media) {
    const extension = fileExtension(item.file.name);
    if (extension) counts.set(extension, (counts.get(extension) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "en"))
    .map(([label, count]) => ({ label, count }));
}

/** How many captions use each word. */
function countWords(captions: string[]): WordCount[] {
  const counts = new Map<string, number>();

  for (const caption of captions) {
    for (const word of new Set(tokenizeCaptionWords(caption))) {
      counts.set(word, (counts.get(word) ?? 0) + 1);
    }
  }

  return [...counts.entries()]
    .map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word, "en"))
    .slice(0, TOP_WORD_LIMIT);
}

function creationTimeline(
  dates: Date[],
  grouping: CreationTimelineGrouping | undefined,
  period: Date,
) {
  if (dates.length === 0) return { buckets: [], grouping: grouping ?? "day" };

  dates.sort((a, b) => a.getTime() - b.getTime());
  const first = dates[0];
  const last = dates[dates.length - 1];
  // Compare calendar days independently of daylight-saving shifts.
  const daySpan =
    (Date.UTC(last.getFullYear(), last.getMonth(), last.getDate()) -
      Date.UTC(first.getFullYear(), first.getMonth(), first.getDate())) /
    86_400_000;
  const monthSpan =
    (last.getFullYear() - first.getFullYear()) * 12 + last.getMonth() - first.getMonth();
  const interval = grouping ?? (daySpan < 14 ? "day" : monthSpan < 12 ? "month" : "year");
  const formatter = new Intl.DateTimeFormat("en", {
    year: "numeric",
    ...(interval !== "year" && { month: "short" }),
    ...(interval === "day" && { day: "numeric" }),
  });
  const counts = new Map<string, number>();
  for (const date of dates) {
    if (interval !== "year" && date.getFullYear() !== period.getFullYear()) continue;
    if (interval === "day" && date.getMonth() !== period.getMonth()) continue;
    const label = formatter.format(date);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const cursor =
    interval === "year"
      ? new Date(first.getFullYear(), 0, 1, 12)
      : new Date(period.getFullYear(), interval === "day" ? period.getMonth() : 0, 1, 12);
  const end =
    interval === "year"
      ? new Date(last.getFullYear(), 0, 1, 12)
      : interval === "month"
        ? new Date(period.getFullYear(), 11, 1, 12)
        : new Date(period.getFullYear(), period.getMonth() + 1, 0, 12);
  const buckets: StatBucket[] = [];
  // Walk calendar buckets so gaps retain their spacing across daylight-saving changes.
  while (cursor <= end) {
    const label = formatter.format(cursor);
    buckets.push({ label, count: counts.get(label) ?? 0 });
    if (interval === "day") cursor.setDate(cursor.getDate() + 1);
    else if (interval === "month") cursor.setMonth(cursor.getMonth() + 1);
    else cursor.setFullYear(cursor.getFullYear() + 1);
  }
  return {
    buckets,
    grouping: interval,
  };
}

function creationDate(item: GalleryItem): Date | undefined {
  if (!item.file.created_at) return undefined;
  const date = new Date(item.file.created_at);
  return Number.isFinite(date.getTime()) ? date : undefined;
}

/** Where the timeline opens: the newest media's period, which today's may not contain. */
export function latestCreationDate(media: GalleryItem[]): Date | undefined {
  let latest: Date | undefined;
  for (const item of media) {
    const date = creationDate(item);
    if (date && (!latest || date > latest)) latest = date;
  }
  return latest;
}

export function computeDatasetStats(
  media: GalleryItem[],
  creationGrouping?: CreationTimelineGrouping,
  creationPeriod = new Date(),
): DatasetStats {
  const captions: string[] = [];
  const lengths: number[] = [];
  const creationDates: Date[] = [];
  const aspectRatioLabels: string[] = [];

  for (const item of media) {
    const created = creationDate(item);
    if (created) creationDates.push(created);

    const length = rangeValue(item, "caption_length");
    if (length != null && item.caption.description) {
      captions.push(item.caption.description);
      lengths.push(length);
    }

    if (rangeValue(item, "megapixels") != null) {
      aspectRatioLabels.push(aspectRatioLabel(item.file.width ?? 0, item.file.height ?? 0));
    }
  }

  lengths.sort((a, b) => a - b);
  const timeline = creationTimeline(creationDates, creationGrouping, creationPeriod);

  return {
    total: media.length,
    captioned: captions.length,
    creationTimeline: timeline.buckets,
    creationTimelineGrouping: timeline.grouping,
    unknownCreationDate: media.length - creationDates.length,
    captionLength:
      lengths.length === 0
        ? null
        : { min: lengths[0], median: median(lengths), max: lengths[lengths.length - 1] },
    topWords: countWords(captions),
    formats: countFormats(media),
    aspectRatios: countAspectRatios(aspectRatioLabels),
  };
}
