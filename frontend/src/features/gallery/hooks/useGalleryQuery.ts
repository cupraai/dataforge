import { useCallback, useDeferredValue, useEffect, useMemo } from "react";
import { getFilterEmptyState } from "@/entities/folder/filters";
import {
  useSearchFilterStore,
  useSearchQuery,
  useSearchRegex,
} from "@/entities/folder/searchFilterStore";
import {
  applyAspectRatioFilter,
  applyExtensionFilter,
  applyFileFilter,
  applyItemFilter,
  applyMediaTypeFilter,
  applyRanges,
  applySizeFilter,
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
  type GallerySize,
  type ItemFilter,
  type MediaTypeFilter,
  type RangeAxis,
  type SortOption,
} from "@/entities/folder/query";
import { regexSearchTexts } from "@/shared/lib/regexSearch";
import { useRegexSearch } from "@/features/gallery/hooks/useRegexSearch";
import type { FiltersUpdate } from "@/entities/folder/useGalleryView";
import {
  NO_GALLERY_FILTERS,
  type GalleryFilters,
} from "@/entities/folder/galleryDisplayPreferences";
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
  const searchQuery = useSearchQuery();
  const searchRegex = useSearchRegex();
  const picksViewKey = useSearchFilterStore((state) => state.picksViewKey);
  const storedSizeFilter = useSearchFilterStore((state) => state.sizeFilter);
  const storedAspectFilter = useSearchFilterStore((state) => state.aspectFilter);
  const storedExtensionFilter = useSearchFilterStore((state) => state.extensionFilter);
  const setSearchQuery = useSearchFilterStore((state) => state.setSearchQuery);
  const setSearchRegex = useSearchFilterStore((state) => state.setSearchRegex);
  const setSizeFilterAction = useSearchFilterStore((state) => state.setSizeFilter);
  const setAspectFilterAction = useSearchFilterStore((state) => state.setAspectFilter);
  const setExtensionFilterAction = useSearchFilterStore((state) => state.setExtensionFilter);
  const clearPicks = useSearchFilterStore((state) => state.clearPicks);
  const syncViewKey = useSearchFilterStore((state) => state.syncViewKey);
  const syncFolderQuery = useSearchFilterStore((state) => state.syncFolderQuery);

  const sameView = picksViewKey === viewKey;
  const sizeFilter = sameView ? storedSizeFilter : null;
  const aspectFilter = sameView ? storedAspectFilter : null;
  const extensionFilter = sameView ? storedExtensionFilter : null;

  useEffect(() => {
    syncViewKey(viewKey);
  }, [syncViewKey, viewKey]);

  useEffect(() => {
    syncFolderQuery({ viewKey, filter, mediaTypeFilter, fileFilter, ranges, sort });
  }, [fileFilter, filter, mediaTypeFilter, ranges, sort, syncFolderQuery, viewKey]);

  const setSizeFilter = useCallback(
    (size: GallerySize | null) => setSizeFilterAction(size, viewKey),
    [setSizeFilterAction, viewKey],
  );
  const setAspectFilter = useCallback(
    (aspect: string | null) => setAspectFilterAction(aspect, viewKey),
    [setAspectFilterAction, viewKey],
  );
  const setExtensionFilter = useCallback(
    (extension: string | null) => setExtensionFilterAction(extension, viewKey),
    [setExtensionFilterAction, viewKey],
  );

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
    clearPicks(viewKey);
    setFilters(NO_GALLERY_FILTERS);
  }, [clearPicks, setFilters, viewKey]);

  // Regex matching runs in a worker under a time budget; every filter below reads its answer.
  const searchTexts = useMemo(
    () =>
      regexSearchTexts(
        items.map((item) => ({ name: item.file.name, description: item.caption.description })),
      ),
    [items],
  );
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

  // What only Statistics picks: an exact size, an aspect ratio or a file extension.
  const applyPicks = useCallback(
    (candidates: GalleryItem[]) =>
      applyExtensionFilter(
        applyAspectRatioFilter(applySizeFilter(candidates, sizeFilter), aspectFilter),
        extensionFilter,
      ),
    [sizeFilter, aspectFilter, extensionFilter],
  );

  // Ranges and Statistics picks narrow every axis below, menu counts included.
  const rangedItems = useMemo(
    () => applyPicks(applyRanges(items, ranges)),
    [applyPicks, items, ranges],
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
      regexMatches,
      sort,
    ],
  );

  const hasActiveSearch = searchQuery.trim().length > 0;
  const rangesOrPicksActive =
    hasActiveRanges(ranges) ||
    sizeFilter !== null ||
    aspectFilter !== null ||
    extensionFilter !== null;
  const hasActiveFilters =
    filter !== "all" || mediaTypeFilter !== "all" || fileFilter !== "all" || rangesOrPicksActive;

  /** What every filter but the ranges keeps; read on demand, as only the range dialog needs it. */
  const rangeBaseItems = useCallback(
    () =>
      filterBySearch(
        applyPicks(
          applyFileFilter(
            applyItemFilter(applyMediaTypeFilter(items, mediaTypeFilter), filter),
            fileFilter,
          ),
        ),
        filterQuery,
        searchRegex,
        regexMatches,
      ),
    [
      applyPicks,
      items,
      mediaTypeFilter,
      filter,
      fileFilter,
      filterQuery,
      searchRegex,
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
        regexMatches,
      ),
    [mediaTypeFilteredItems, fileFilter, filterQuery, searchRegex, regexMatches],
  );

  const mediaTypeFilterCountItems = useMemo(
    () =>
      filterBySearch(
        applyFileFilter(captionScopedItems, fileFilter),
        filterQuery,
        searchRegex,
        regexMatches,
      ),
    [captionScopedItems, fileFilter, filterQuery, searchRegex, regexMatches],
  );

  // Files-option counts: this axis off, the others on, so each number is what it leaves.
  const fileFilterCountItems = useMemo(
    () => filterBySearch(captionFilteredItems, filterQuery, searchRegex, regexMatches),
    [captionFilteredItems, filterQuery, searchRegex, regexMatches],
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
        hasRanges: rangesOrPicksActive,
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
      rangesOrPicksActive,
    ],
  );

  return useMemo(
    () => ({
      filter,
      setFilter,
      mediaTypeFilter,
      setMediaTypeFilter,
      fileFilter,
      setFileFilter,
      sizeFilter,
      setSizeFilter,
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
      highlightQuery,
      setSearchQuery,
      setSearchRegex,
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
    }),
    [
      aspectFilter,
      captionedCount,
      extensionFilter,
      fileFilter,
      fileFilterCounts,
      filter,
      filterCounts,
      filterEmptyState,
      filteredItems,
      hasActiveFilters,
      hasActiveSearch,
      highlightQuery,
      mediaTypeFilter,
      mediaTypeFilterCounts,
      rangeBaseItems,
      ranges,
      resetFilters,
      searchQuery,
      searchRegex,
      setAspectFilter,
      setExtensionFilter,
      setFileFilter,
      setFilter,
      setMediaTypeFilter,
      setRange,
      setRanges,
      setSearchQuery,
      setSearchRegex,
      setSizeFilter,
      setSort,
      sizeFilter,
      sort,
    ],
  );
}
