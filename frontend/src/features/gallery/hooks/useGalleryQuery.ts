import { useCallback, useDeferredValue, useMemo, useState } from "react";
import { getFilterEmptyState } from "@/features/gallery/lib/filters";
import {
  cacheGallerySessionQuery,
  readGallerySessionQuery,
} from "@/features/gallery/lib/sessionPreferences";
import {
  applyAspectRatioFilter,
  applyExtensionFilter,
  applyFileFilter,
  applyItemFilter,
  applyMediaTypeFilter,
  applyRanges,
  countCaptioned,
  countFileFilters,
  countIssues,
  countMediaType,
  filterBySearch,
  hasActiveRanges,
  processGalleryItems,
  searchRegexError,
  type FileFilter,
  type GalleryRange,
  type GalleryRanges,
  type ItemFilter,
  type MediaTypeFilter,
  type RangeAxis,
  type SortOption,
} from "@/features/gallery/lib/query";
import { regexSearchTexts } from "@/features/gallery/lib/regexSearch";
import { useRegexSearch } from "@/features/gallery/hooks/useRegexSearch";
import type { FiltersUpdate } from "@/features/gallery/hooks/useGalleryView";
import {
  NO_GALLERY_FILTERS,
  type GalleryFilters,
} from "@/features/gallery/preferences/galleryDisplayPreferences";
import type { GalleryItem } from "@/shared/types";

/** The open folder's remembered choices; the caller owns them with its other view choices. */
export interface FolderQueryChoices extends GalleryFilters {
  sort: SortOption;
  setSort: (value: SortOption) => void;
  setFilters: (update: FiltersUpdate) => void;
}

export function useGalleryQuery(
  items: GalleryItem[],
  { sort, setSort, filter, mediaTypeFilter, fileFilter, ranges, setFilters }: FolderQueryChoices,
  viewKey?: string,
) {
  const [searchQuery, setSearchQueryState] = useState(() => readGallerySessionQuery().searchQuery);
  const [searchRegex, setSearchRegexState] = useState(() => readGallerySessionQuery().searchRegex);
  const [searchNames, setSearchNamesState] = useState(() => readGallerySessionQuery().searchNames);
  const [aspectFilter, setAspectFilter] = useState<string | null>(null);
  const [extensionFilter, setExtensionFilter] = useState<string | null>(null);
  const [scopedViewKey, setScopedViewKey] = useState(viewKey);
  if (scopedViewKey !== viewKey) {
    setScopedViewKey(viewKey);
    setAspectFilter(null);
    setExtensionFilter(null);
  }

  // Typing stays responsive in a large folder: the grid catches up with the query.
  const filterQuery = useDeferredValue(searchQuery);

  const setFilter = useCallback((value: ItemFilter) => setFilters({ filter: value }), [setFilters]);

  const setMediaTypeFilter = useCallback(
    (value: MediaTypeFilter) => setFilters({ mediaTypeFilter: value }),
    [setFilters],
  );

  const setFileFilter = useCallback(
    (value: FileFilter) => setFilters({ fileFilter: value }),
    [setFilters],
  );

  /** `null` removes the axis's range. */
  const setRange = useCallback(
    (axis: RangeAxis, range: GalleryRange | null) =>
      setFilters((current) => {
        const next = { ...current.ranges };
        if (range) next[axis] = range;
        else delete next[axis];
        return { ranges: next };
      }),
    [setFilters],
  );

  const setRanges = useCallback(
    (value: GalleryRanges) => setFilters({ ranges: value }),
    [setFilters],
  );

  // Search is deliberately untouched: it has its own clear button and its own intent.
  const resetFilters = useCallback(() => {
    setAspectFilter(null);
    setExtensionFilter(null);
    setFilters(NO_GALLERY_FILTERS);
  }, [setFilters]);

  const setSearchQuery = useCallback((value: string) => {
    setSearchQueryState(value);
    cacheGallerySessionQuery({ searchQuery: value });
  }, []);

  const setSearchRegex = useCallback((value: boolean) => {
    setSearchRegexState(value);
    cacheGallerySessionQuery({ searchRegex: value });
  }, []);

  const setSearchNames = useCallback((value: boolean) => {
    setSearchNamesState(value);
    cacheGallerySessionQuery({ searchNames: value });
  }, []);

  // Regex matching runs in a worker under a time budget; every filter below reads its answer.
  const searchTexts = useMemo(() => regexSearchTexts(items), [items]);
  const trimmedFilterQuery = filterQuery.trim();
  const regexPattern =
    searchRegex && trimmedFilterQuery && !searchRegexError(trimmedFilterQuery)
      ? trimmedFilterQuery
      : null;
  const regexSearch = useRegexSearch(regexPattern, searchTexts);
  const regexMatches = regexSearch.status === "idle" ? null : regexSearch.matches;
  // Highlights test the pattern on this thread, so only one the worker finished in time is used.
  const highlightQuery = !searchRegex
    ? searchQuery
    : regexSearch.status === "ready"
      ? filterQuery
      : "";

  // Ranges, aspect ratio, and extension narrow every axis below, menu counts included.
  const rangedItems = useMemo(
    () =>
      applyExtensionFilter(
        applyAspectRatioFilter(applyRanges(items, ranges), aspectFilter),
        extensionFilter,
      ),
    [items, ranges, aspectFilter, extensionFilter],
  );

  const mediaTypeFilteredItems = useMemo(
    () => applyMediaTypeFilter(rangedItems, mediaTypeFilter),
    [rangedItems, mediaTypeFilter],
  );

  const captionScopedItems = useMemo(
    () => applyItemFilter(rangedItems, filter),
    [rangedItems, filter],
  );

  const captionFilteredItems = useMemo(
    () => applyItemFilter(mediaTypeFilteredItems, filter),
    [mediaTypeFilteredItems, filter],
  );

  const filterMatchedItems = useMemo(
    () => applyFileFilter(captionFilteredItems, fileFilter),
    [captionFilteredItems, fileFilter],
  );

  const filteredItems = useMemo(
    () =>
      processGalleryItems(rangedItems, {
        filter,
        mediaTypeFilter,
        fileFilter,
        searchQuery: filterQuery,
        searchRegex,
        searchNames,
        regexMatches,
        sort,
      }),
    [
      rangedItems,
      filter,
      mediaTypeFilter,
      fileFilter,
      filterQuery,
      searchRegex,
      searchNames,
      regexMatches,
      sort,
    ],
  );

  const hasActiveSearch = searchQuery.trim().length > 0;
  const rangesActive = hasActiveRanges(ranges);
  const hasActiveFilters =
    filter !== "all" ||
    mediaTypeFilter !== "all" ||
    fileFilter !== "all" ||
    rangesActive ||
    aspectFilter !== null ||
    extensionFilter !== null;

  /** What every filter but the ranges keeps; read on demand, as only the range dialog needs it. */
  const rangeBaseItems = useCallback(
    () =>
      filterBySearch(
        applyExtensionFilter(
          applyAspectRatioFilter(
            applyFileFilter(
              applyItemFilter(applyMediaTypeFilter(items, mediaTypeFilter), filter),
              fileFilter,
            ),
            aspectFilter,
          ),
          extensionFilter,
        ),
        filterQuery,
        searchRegex,
        searchNames,
        regexMatches,
      ),
    [
      items,
      mediaTypeFilter,
      filter,
      fileFilter,
      aspectFilter,
      extensionFilter,
      filterQuery,
      searchRegex,
      searchNames,
      regexMatches,
    ],
  );

  const captionedCount = useMemo(() => countCaptioned(items), [items]);

  // Each axis counts with the others applied, so a menu count is what picking it leaves.
  const captionFilterCountItems = useMemo(
    () =>
      filterBySearch(
        applyFileFilter(mediaTypeFilteredItems, fileFilter),
        filterQuery,
        searchRegex,
        searchNames,
        regexMatches,
      ),
    [mediaTypeFilteredItems, fileFilter, filterQuery, searchRegex, searchNames, regexMatches],
  );

  const mediaTypeFilterCountItems = useMemo(
    () =>
      filterBySearch(
        applyFileFilter(captionScopedItems, fileFilter),
        filterQuery,
        searchRegex,
        searchNames,
        regexMatches,
      ),
    [captionScopedItems, fileFilter, filterQuery, searchRegex, searchNames, regexMatches],
  );

  // Files-option counts: this axis off, the others on, so each number is what it leaves.
  const fileFilterCountItems = useMemo(
    () => filterBySearch(captionFilteredItems, filterQuery, searchRegex, searchNames, regexMatches),
    [captionFilteredItems, filterQuery, searchRegex, searchNames, regexMatches],
  );

  const filterCounts = useMemo(() => {
    const captioned = countCaptioned(captionFilterCountItems);
    const issue = countIssues(captionFilterCountItems);
    return {
      all: captionFilterCountItems.length,
      captioned,
      issue,
      uncaptioned: captionFilterCountItems.length - captioned,
    } as const;
  }, [captionFilterCountItems]);

  const fileFilterCounts = useMemo(
    () => countFileFilters(fileFilterCountItems),
    [fileFilterCountItems],
  );

  const mediaTypeFilterCounts = useMemo(() => {
    const images = countMediaType(mediaTypeFilterCountItems, "image");
    const videos = countMediaType(mediaTypeFilterCountItems, "video");
    const audio = countMediaType(mediaTypeFilterCountItems, "audio");
    return {
      all: mediaTypeFilterCountItems.length,
      image: images,
      video: videos,
      audio,
    } as const;
  }, [mediaTypeFilterCountItems]);

  const filterEmptyState = useMemo(
    () =>
      getFilterEmptyState({
        filter,
        mediaTypeFilter,
        fileFilter,
        searchQuery: filterQuery,
        searchError: searchRegex ? searchRegexError(filterQuery) : null,
        searchTooSlow: regexSearch.status === "too-expensive",
        hasFilterMatches: filterMatchedItems.length > 0,
        hasRanges: rangesActive || aspectFilter !== null || extensionFilter !== null,
        imageCount: countMediaType(items, "image"),
        videoCount: countMediaType(items, "video"),
        audioCount: countMediaType(items, "audio"),
        totalCount: items.length,
      }),
    [
      filterMatchedItems.length,
      filter,
      items,
      mediaTypeFilter,
      fileFilter,
      filterQuery,
      searchRegex,
      regexSearch.status,
      rangesActive,
      aspectFilter,
      extensionFilter,
    ],
  );

  return {
    filter,
    setFilter,
    mediaTypeFilter,
    setMediaTypeFilter,
    fileFilter,
    setFileFilter,
    aspectFilter,
    setAspectFilter,
    extensionFilter,
    setExtensionFilter,
    ranges,
    setRange,
    setRanges,
    rangeBaseItems,
    resetFilters,
    searchQuery,
    searchRegex,
    searchNames,
    highlightQuery,
    setSearchQuery,
    setSearchRegex,
    setSearchNames,
    sort,
    setSort,
    filteredItems,
    hasActiveSearch,
    hasActiveFilters,
    captionedCount,
    filterCounts,
    mediaTypeFilterCounts,
    fileFilterCounts,
    filterEmptyState,
  };
}
