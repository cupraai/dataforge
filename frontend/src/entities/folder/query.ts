import { captionLength } from "@/entities/asset/model/captionLength";
import { aspectRatioLabel } from "@/entities/asset/model/aspectRatio";
import { isResolvableIssueItem } from "@/entities/asset/model/issues";
import { isDuplicateItem } from "@/entities/asset/model/duplicates";
import { hasQualityFindings } from "@/entities/asset/model/quality";
import { isCandidateItem } from "@/entities/asset/model/candidateReview";
import { isUncaptionedItem } from "@/entities/asset/reviewJump";
import { isStarred } from "@/entities/asset/model/starPatch";
import { isAudio, isMotion, isVideo } from "@/entities/asset/model/itemKind";
import { SEARCH_REGEX_FLAGS, compileSearchRegex } from "@/shared/lib/regexSearch";
import { DEFAULT_GALLERY_SORT } from "@/shared/constants";
import { durationSeconds } from "@/shared/lib/format";
import type {
  GalleryCaptionFilter,
  GalleryFileFilter,
  GalleryItem,
  GalleryMediaTypeFilter,
  GalleryRange as WireGalleryRange,
  GalleryRanges as WireGalleryRanges,
  GallerySort,
} from "@/shared/types";

export type SortOption = GallerySort;

// Every filter is remembered per folder with its sort, so the wire types are the source.
export type ItemFilter = GalleryCaptionFilter;

/** video means has motion, so it covers GIFs as well as MP4s. */
export type MediaTypeFilter = GalleryMediaTypeFilter;

export type FileFilter = GalleryFileFilter;

export type FileFilterKind = Exclude<FileFilter, "all" | `not-${string}`>;

/** What a Files filter tests; each is offered as itself and, with a `not-` prefix, inverted. */
export const FILE_FILTER_KINDS = [
  "starred",
  "edited",
  "watermarked",
  "duplicates",
  "quality",
  "candidates",
] as const satisfies readonly FileFilterKind[];

export type GalleryRange = WireGalleryRange;

/** A file without an axis's value, e.g. a still for duration, never matches that axis. */
export type GalleryRanges = WireGalleryRanges;

export type RangeAxis = keyof GalleryRanges;

export const RANGE_AXES: readonly RangeAxis[] = ["megapixels", "duration", "caption_length"];

const RANGE_UNITS: Record<RangeAxis, string> = {
  megapixels: "MP",
  duration: "s",
  caption_length: "characters",
};

const ITEM_FILTER_VALUES = new Set<ItemFilter>(["all", "captioned", "issue", "uncaptioned"]);

const MEDIA_TYPE_FILTER_VALUES = new Set<MediaTypeFilter>(["all", "image", "video", "audio"]);

const FILE_FILTER_VALUES = new Set<FileFilter>([
  "all",
  ...FILE_FILTER_KINDS,
  ...FILE_FILTER_KINDS.map(negateFileFilterKind),
]);

export function isItemFilter(value: string | null): value is ItemFilter {
  return value !== null && ITEM_FILTER_VALUES.has(value as ItemFilter);
}

export function isMediaTypeFilter(value: string | null): value is MediaTypeFilter {
  return value !== null && MEDIA_TYPE_FILTER_VALUES.has(value as MediaTypeFilter);
}

export function isFileFilter(value: string | null): value is FileFilter {
  return value !== null && FILE_FILTER_VALUES.has(value as FileFilter);
}

export function parseItemFilter(value: string): ItemFilter {
  return isItemFilter(value) ? value : "all";
}

export function parseMediaTypeFilter(value: string): MediaTypeFilter {
  return isMediaTypeFilter(value) ? value : "all";
}

export function parseFileFilter(value: string): FileFilter {
  return isFileFilter(value) ? value : "all";
}

export function negateFileFilterKind(kind: FileFilterKind): `not-${FileFilterKind}` {
  return `not-${kind}`;
}

export function isInvertedFileFilter(filter: FileFilter): boolean {
  return filter.startsWith("not-");
}

/** The same filter the other way round; "all" has no inverse. */
export function invertFileFilter(filter: FileFilter): FileFilter {
  if (filter === "all") return filter;
  return isInvertedFileFilter(filter)
    ? (filter.slice(4) as FileFilterKind)
    : negateFileFilterKind(filter as FileFilterKind);
}

export const DEFAULT_SORT: SortOption = DEFAULT_GALLERY_SORT;

export const SORT_OPTIONS: { value: SortOption; label: string }[] = [
  { value: "name-asc", label: "Name (A–Z)" },
  { value: "name-desc", label: "Name (Z–A)" },
  { value: "date-asc", label: "Date modified (oldest)" },
  { value: "date-desc", label: "Date modified (newest)" },
  { value: "created-asc", label: "Date created (oldest)" },
  { value: "created-desc", label: "Date created (newest)" },
  { value: "starred-asc", label: "Date starred (oldest)" },
  { value: "starred-desc", label: "Date starred (newest)" },
  { value: "size-asc", label: "File size (smallest)" },
  { value: "size-desc", label: "File size (largest)" },
  { value: "caption-asc", label: "Caption length (shortest)" },
  { value: "caption-desc", label: "Caption length (longest)" },
  { value: "megapixels-asc", label: "Megapixels (smallest)" },
  { value: "megapixels-desc", label: "Megapixels (largest)" },
  { value: "duration-asc", label: "Duration (shortest)" },
  { value: "duration-desc", label: "Duration (longest)" },
];

export function sortOptionLabel(value: SortOption): string {
  return SORT_OPTIONS.find((option) => option.value === value)?.label ?? value;
}

const SORT_OPTION_VALUES = new Set<SortOption>(SORT_OPTIONS.map((option) => option.value));

export function isSortOption(value: string): value is SortOption {
  return SORT_OPTION_VALUES.has(value as SortOption);
}

export function parseSortOption(value: string): SortOption {
  return isSortOption(value) ? value : DEFAULT_SORT;
}

function compareNames(a: GalleryItem, b: GalleryItem): number {
  return a.file.name.localeCompare(b.file.name, "en", { sensitivity: "base" });
}

function timestamp(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

function modifiedTimestamp(item: GalleryItem): number {
  return timestamp(item.file.modified_at) ?? 0;
}

/** Filesystems without a birthtime (most Linux ones) fall back to the modified time. */
function createdTimestamp(item: GalleryItem): number {
  return timestamp(item.file.created_at) ?? modifiedTimestamp(item);
}

function fileSize(item: GalleryItem): number {
  return item.file.size ?? 0;
}

function totalMegapixels(item: GalleryItem): number {
  const width = item.file.width ?? 0;
  const height = item.file.height ?? 0;
  if (width <= 0 || height <= 0) return 0;
  return (width * height) / 1_000_000;
}

function videoDuration(item: GalleryItem): number {
  return durationSeconds(item.file.duration) ?? 0;
}

type NumericSort = Exclude<SortOption, `name-${string}` | `starred-${string}`>;

const NUMERIC_SORT: Record<NumericSort, (item: GalleryItem) => number> = {
  "date-asc": modifiedTimestamp,
  "date-desc": modifiedTimestamp,
  "created-asc": createdTimestamp,
  "created-desc": createdTimestamp,
  "size-asc": fileSize,
  "size-desc": fileSize,
  "caption-asc": captionLength,
  "caption-desc": captionLength,
  "megapixels-asc": totalMegapixels,
  "megapixels-desc": totalMegapixels,
  "duration-asc": videoDuration,
  "duration-desc": videoDuration,
};

/** Starred files first in either direction, by star time; the unstarred follow by name. */
function sortByStarTime(items: GalleryItem[], descending: boolean): GalleryItem[] {
  return items
    .map((item) => ({ item, starred: timestamp(item.file.starred_at) }))
    .sort((left, right) => {
      if (left.starred === null || right.starred === null) {
        return (
          Number(left.starred === null) - Number(right.starred === null) ||
          compareNames(left.item, right.item)
        );
      }
      const order = descending ? right.starred - left.starred : left.starred - right.starred;
      return order || compareNames(left.item, right.item);
    })
    .map((entry) => entry.item);
}

export function sortGalleryItems(items: GalleryItem[], sort: SortOption): GalleryItem[] {
  if (sort === "name-asc") return [...items].sort(compareNames);
  if (sort === "name-desc") return [...items].sort((a, b) => compareNames(b, a));
  if (sort === "starred-asc" || sort === "starred-desc") {
    return sortByStarTime(items, sort === "starred-desc");
  }

  const valueOf = NUMERIC_SORT[sort];
  if (!valueOf) return [...items].sort(compareNames);

  const descending = sort.endsWith("-desc");
  return items
    .map((item) => ({ item, value: valueOf(item) }))
    .sort(
      (left, right) =>
        (descending ? right.value - left.value : left.value - right.value) ||
        compareNames(left.item, right.item),
    )
    .map((entry) => entry.item);
}

/** Why a regex search query does not compile, or null when it does (or is blank). */
export function searchRegexError(query: string): string | null {
  const trimmed = query.trim();
  if (!trimmed) return null;
  try {
    new RegExp(trimmed, SEARCH_REGEX_FLAGS);
    return null;
  } catch (error) {
    // Chrome prefixes "Invalid regular expression: /pattern/flags: "; keep only the reason.
    const reason = (error instanceof Error ? error.message : "").split(": ").pop()?.trim();
    if (!reason) return "Invalid pattern";
    return reason.charAt(0).toUpperCase() + reason.slice(1);
  }
}

type TextMatcher = (text: string) => boolean;

/** From `regexMatches` when the worker has them, else tested here; invalid matches nothing. */
function regexMatcher(query: string, regexMatches?: ReadonlySet<string> | null): TextMatcher {
  if (regexMatches) return (text) => regexMatches.has(text);
  const pattern = compileSearchRegex(query);
  return pattern ? (text) => pattern.test(text) : () => false;
}

function matchesSearchQuery(
  query: string,
  matcher: TextMatcher | null,
  name: string,
  description?: string | null,
): boolean {
  if (matcher) {
    if (matcher(name)) return true;
    return description != null && matcher(description);
  }

  const needle = query.toLowerCase();
  if (name.toLowerCase().includes(needle)) return true;
  return description?.toLowerCase().includes(needle) ?? false;
}

/** Matches captions and file names; `regexMatches` keeps regex patterns off this thread. */
export function filterBySearch(
  items: GalleryItem[],
  query: string,
  regex: boolean,
  regexMatches?: ReadonlySet<string> | null,
): GalleryItem[] {
  const trimmed = query.trim();
  if (!trimmed) return items;

  const matcher = regex ? regexMatcher(trimmed, regexMatches) : null;

  return items.filter((item) =>
    matchesSearchQuery(trimmed, matcher, item.file.name, item.caption.description),
  );
}

export function applyItemFilter(items: GalleryItem[], filter: ItemFilter): GalleryItem[] {
  if (filter === "captioned") return items.filter((item) => item.caption.has_description);
  if (filter === "issue") return items.filter(isResolvableIssueItem);
  if (filter === "uncaptioned") return items.filter(isUncaptionedItem);
  return items;
}

const FILE_FILTER_TESTS: Record<FileFilterKind, (item: GalleryItem) => boolean> = {
  starred: isStarred,
  edited: isEditedItem,
  watermarked: (item) => item.edit.has_watermarked_copy,
  duplicates: isDuplicateItem,
  quality: hasQualityFindings,
  candidates: isCandidateItem,
};

export function applyFileFilter(items: GalleryItem[], fileFilter: FileFilter): GalleryItem[] {
  if (fileFilter === "all") return items;
  const negated = isInvertedFileFilter(fileFilter);
  const test = FILE_FILTER_TESTS[(negated ? fileFilter.slice(4) : fileFilter) as FileFilterKind];
  return items.filter((item) => test(item) !== negated);
}

/** What each Files choice keeps of `items`; an inverted choice keeps the rest. */
export function countFileFilters(items: GalleryItem[]): Record<FileFilter, number> {
  const counts = { all: items.length } as Record<FileFilter, number>;
  for (const kind of FILE_FILTER_KINDS) {
    const count = countBy(items, FILE_FILTER_TESTS[kind]);
    counts[kind] = count;
    counts[negateFileFilterKind(kind)] = items.length - count;
  }
  return counts;
}

export function matchesMediaTypeFilter(item: GalleryItem, filter: MediaTypeFilter): boolean {
  if (filter === "image") return item.file.media_type === "image";
  if (filter === "video") return isMotion(item);
  if (filter === "audio") return isAudio(item);
  return true;
}

export function applyMediaTypeFilter(items: GalleryItem[], filter: MediaTypeFilter): GalleryItem[] {
  if (filter === "all") return items;
  return items.filter((item) => matchesMediaTypeFilter(item, filter));
}

/** Measured as Statistics measures it; `null` when the file has none. */
export function rangeValue(item: GalleryItem, axis: RangeAxis): number | null {
  if (axis === "caption_length") {
    return item.caption.status === "text" && item.caption.description ? captionLength(item) : null;
  }
  if (axis === "duration") return isVideo(item) ? durationSeconds(item.file.duration) : null;
  if (isAudio(item)) return null;
  const width = item.file.width ?? 0;
  const height = item.file.height ?? 0;
  return width > 0 && height > 0 ? (width * height) / 1_000_000 : null;
}

export function isActiveRange(range: GalleryRange | null | undefined): range is GalleryRange {
  return range != null && (range.min != null || range.max != null);
}

export function hasActiveRanges(ranges: GalleryRanges): boolean {
  return RANGE_AXES.some((axis) => isActiveRange(ranges[axis]));
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** A usable range from stored JSON, or `null` for one that is malformed, empty or inverted. */
export function parseRange(value: unknown): GalleryRange | null {
  if (!value || typeof value !== "object") return null;
  const { min, max } = value as Record<string, unknown>;
  const range = { min: finiteOrNull(min), max: finiteOrNull(max) };
  if (min != null && range.min == null) return null;
  if (max != null && range.max == null) return null;
  if (!isActiveRange(range)) return null;
  if (range.min != null && range.max != null && range.min >= range.max) return null;
  return range;
}

/** Only the axes this build knows, each with a usable range. */
export function parseRanges(value: unknown): GalleryRanges {
  if (!value || typeof value !== "object") return {};
  const stored = value as Record<string, unknown>;
  const ranges: GalleryRanges = {};
  for (const axis of RANGE_AXES) {
    const range = parseRange(stored[axis]);
    if (range) ranges[axis] = range;
  }
  return ranges;
}

/** `min <= value < max`, the half-open interval Statistics buckets use. */
function inRange(value: number, range: GalleryRange): boolean {
  return (range.min == null || value >= range.min) && (range.max == null || value < range.max);
}

export function applyRanges(items: GalleryItem[], ranges: GalleryRanges): GalleryItem[] {
  const active = RANGE_AXES.flatMap((axis) => {
    const range = ranges[axis];
    return isActiveRange(range) ? [{ axis, range }] : [];
  });
  if (active.length === 0) return items;

  return items.filter((item) =>
    active.every(({ axis, range }) => {
      const value = rangeValue(item, axis);
      return value != null && inRange(value, range);
    }),
  );
}

function formatBound(value: number): string {
  return String(Number(value.toFixed(2)));
}

/** "1 – 2 MP", "≥ 4 s", "< 256 characters": the Statistics label style, with the unit. */
export function formatRange(axis: RangeAxis, range: GalleryRange): string {
  const unit = RANGE_UNITS[axis];
  if (range.min != null && range.max != null) {
    return `${formatBound(range.min)} – ${formatBound(range.max)} ${unit}`;
  }
  if (range.min != null) return `≥ ${formatBound(range.min)} ${unit}`;
  return `< ${formatBound(range.max ?? 0)} ${unit}`;
}

/** Dotted lowercase file extension (e.g. `".png"`), or null when the name has none. */
export function itemExtension(item: GalleryItem): string | null {
  const dot = item.file.name.lastIndexOf(".");
  if (dot <= 0) return null;
  return item.file.name.slice(dot).toLowerCase();
}

export function applyAspectRatioFilter(
  items: GalleryItem[],
  aspectRatio: string | null,
): GalleryItem[] {
  if (!aspectRatio) return items;
  return items.filter(
    (item) =>
      item.file.width != null &&
      item.file.height != null &&
      item.file.width > 0 &&
      item.file.height > 0 &&
      aspectRatioLabel(item.file.width, item.file.height) === aspectRatio,
  );
}

/** The exact pixel size of one dot in the Statistics size map. */
export interface GallerySize {
  width: number;
  height: number;
}

export function applySizeFilter(items: GalleryItem[], size: GallerySize | null): GalleryItem[] {
  if (!size) return items;
  return items.filter((item) => item.file.width === size.width && item.file.height === size.height);
}

export function applyExtensionFilter(
  items: GalleryItem[],
  extension: string | null,
): GalleryItem[] {
  if (!extension) return items;
  const target = extension.toLowerCase();
  return items.filter((item) => itemExtension(item) === target);
}

export function processGalleryItems(
  items: GalleryItem[],
  options: {
    filter: ItemFilter;
    mediaTypeFilter: MediaTypeFilter;
    fileFilter: FileFilter;
    ranges?: GalleryRanges;
    aspectFilter?: string | null;
    extensionFilter?: string | null;
    searchQuery: string;
    searchRegex: boolean;
    regexMatches?: ReadonlySet<string> | null;
    sort: SortOption;
  },
): GalleryItem[] {
  return sortGalleryItems(
    filterBySearch(
      applyExtensionFilter(
        applyAspectRatioFilter(
          applyRanges(
            applyFileFilter(
              applyItemFilter(applyMediaTypeFilter(items, options.mediaTypeFilter), options.filter),
              options.fileFilter,
            ),
            options.ranges ?? {},
          ),
          options.aspectFilter ?? null,
        ),
        options.extensionFilter ?? null,
      ),
      options.searchQuery,
      options.searchRegex,
      options.regexMatches,
    ),
    options.sort,
  );
}

function countBy<T>(items: T[], predicate: (item: T) => boolean): number {
  let count = 0;
  for (const item of items) {
    if (predicate(item)) count += 1;
  }
  return count;
}

/** The backup an edit leaves behind is what marks a file as changed. */
export function isEditedItem(item: GalleryItem): boolean {
  return item.edit.has_backup;
}

export function countCaptioned(items: GalleryItem[]): number {
  return countBy(items, (item) => item.caption.has_description);
}

export function countIssues(items: GalleryItem[]): number {
  return countBy(items, isResolvableIssueItem);
}

export function countMediaType(items: GalleryItem[], filter: MediaTypeFilter): number {
  return countBy(items, (item) => matchesMediaTypeFilter(item, filter));
}
