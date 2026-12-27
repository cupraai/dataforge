import { folderCaseKey } from "@/features/folder/lib/folderPath";
import { isGalleryDisplayMode, parseDisplayMode } from "@/features/gallery/lib/displayMode";
import {
  isFileFilter,
  isItemFilter,
  isMediaTypeFilter,
  isSortOption,
  parseFileFilter,
  parseItemFilter,
  parseMediaTypeFilter,
  parseRanges,
  parseSortOption,
  type FileFilter,
  type GalleryRanges,
  type ItemFilter,
  type MediaTypeFilter,
  type SortOption,
} from "@/features/gallery/lib/query";
import { putJson, requestJson } from "@/shared/api/http";
import { readStoredJson, writeStoredJson } from "@/shared/lib/storage";
import type {
  GalleryDisplayMode,
  GalleryDisplaySettingsResponse,
  GalleryDisplaySettingsUpdate,
} from "@/shared/types";

/** Everything in the filter menu; search is not, and stays with the session. */
export interface GalleryFilters {
  filter: ItemFilter;
  mediaTypeFilter: MediaTypeFilter;
  fileFilter: FileFilter;
  ranges: GalleryRanges;
}

export const NO_GALLERY_FILTERS: GalleryFilters = {
  filter: "all",
  mediaTypeFilter: "all",
  fileFilter: "all",
  ranges: {},
};

/** How one folder's gallery is shown; each folder remembers its own. */
export interface GalleryView extends GalleryFilters {
  mode: GalleryDisplayMode;
  sort: SortOption;
}

const WIRE_FIELDS = {
  mode: "mode",
  sort: "sort",
  filter: "caption_filter",
  mediaTypeFilter: "media_type_filter",
  fileFilter: "file_filter",
  ranges: "ranges",
} as const satisfies Record<keyof GalleryView, keyof GalleryDisplaySettingsUpdate>;

const CACHE_KEY = "gallery-views";
const CACHE_LIMIT = 50;

type ViewCache = Record<string, GalleryView>;

function cacheKeyFor(folderPath: string): string {
  return folderCaseKey(folderPath);
}

/** A mirrored view, or `null` for one with an unknown choice. */
function parseView(value: unknown): GalleryView | null {
  if (typeof value !== "object" || value === null) return null;
  const { mode, sort, filter, mediaTypeFilter, fileFilter, ranges } = value as Record<
    string,
    unknown
  >;
  if (typeof mode !== "string" || !isGalleryDisplayMode(mode)) return null;
  if (typeof sort !== "string" || !isSortOption(sort)) return null;
  if (typeof filter !== "string" || !isItemFilter(filter)) return null;
  if (typeof mediaTypeFilter !== "string" || !isMediaTypeFilter(mediaTypeFilter)) return null;
  if (typeof fileFilter !== "string" || !isFileFilter(fileFilter)) return null;
  return { mode, sort, filter, mediaTypeFilter, fileFilter, ranges: parseRanges(ranges) };
}

function parseCache(value: unknown): ViewCache | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, entry]) => {
      const view = parseView(entry);
      return view ? [[key, view]] : [];
    }),
  );
}

function readCache(): ViewCache {
  return readStoredJson<ViewCache>(CACHE_KEY, parseCache, {});
}

export function forgetCachedGalleryViews(): void {
  writeStoredJson(CACHE_KEY, {});
}

export function readCachedGalleryView(folderPath: string | undefined): GalleryView | null {
  if (!folderPath) return null;
  return readCache()[cacheKeyFor(folderPath)] ?? null;
}

function cacheGalleryView(folderPath: string, view: GalleryView): void {
  const key = cacheKeyFor(folderPath);
  const cache = readCache();
  // Re-inserting moves the folder to the end so the trim drops the least recently chosen.
  delete cache[key];
  cache[key] = view;

  const keys = Object.keys(cache);
  for (const stale of keys.slice(0, Math.max(0, keys.length - CACHE_LIMIT))) {
    delete cache[stale];
  }

  writeStoredJson(CACHE_KEY, cache);
}

function viewFromWire(data: GalleryDisplaySettingsResponse): GalleryView {
  return {
    mode: parseDisplayMode(data.mode),
    sort: parseSortOption(data.sort),
    filter: parseItemFilter(data.caption_filter),
    mediaTypeFilter: parseMediaTypeFilter(data.media_type_filter),
    fileFilter: parseFileFilter(data.file_filter),
    ranges: parseRanges(data.ranges),
  };
}

export async function fetchGalleryView(folderPath: string): Promise<GalleryView> {
  const params = new URLSearchParams({ path: folderPath });
  const view = viewFromWire(
    await requestJson<GalleryDisplaySettingsResponse>(`/api/preferences/gallery-display?${params}`),
  );
  cacheGalleryView(folderPath, view);
  return view;
}

/** `view` is the whole view as now shown, so the mirror holds it before the save returns. */
export async function updateGalleryView(
  folderPath: string,
  view: GalleryView,
  change: Partial<GalleryView>,
): Promise<GalleryView> {
  cacheGalleryView(folderPath, view);

  const body: GalleryDisplaySettingsUpdate = { folder_path: folderPath };
  for (const [field, value] of Object.entries(change)) {
    if (value === undefined) continue;
    Object.assign(body, { [WIRE_FIELDS[field as keyof GalleryView]]: value });
  }
  const saved = viewFromWire(
    await putJson<GalleryDisplaySettingsResponse>("/api/preferences/gallery-display", body),
  );
  cacheGalleryView(folderPath, saved);
  return saved;
}
