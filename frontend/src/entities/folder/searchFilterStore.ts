import { create } from "zustand";
import { registerStoreReset } from "@/shared/stores/storeRegistry";
import {
  NO_GALLERY_FILTERS,
  type GalleryFilters,
} from "@/entities/folder/galleryDisplayPreferences";
import {
  DEFAULT_SORT,
  hasActiveRanges,
  type FileFilter,
  type GalleryRanges,
  type GallerySize,
  type ItemFilter,
  type MediaTypeFilter,
  type SortOption,
} from "@/entities/folder/query";
import {
  cacheGallerySessionQuery,
  readGallerySessionQuery,
} from "@/entities/folder/sessionPreferences";

export interface SyncedFolderQuery extends GalleryFilters {
  viewKey: string | undefined;
  sort: SortOption;
}

interface SearchFilterStoreState {
  sessionHydrated: boolean;
  searchQuery: string;
  searchRegex: boolean;
  /** Which folder/view the ephemeral Statistics picks belong to. */
  picksViewKey: string | undefined;
  sizeFilter: GallerySize | null;
  aspectFilter: string | null;
  extensionFilter: string | null;
  /** Mirrored active folder query so Library, Review, and Statistics share one source. */
  viewKey: string | undefined;
  filter: ItemFilter;
  mediaTypeFilter: MediaTypeFilter;
  fileFilter: FileFilter;
  ranges: GalleryRanges;
  sort: SortOption;
  setSearchQuery: (value: string) => void;
  setSearchRegex: (value: boolean) => void;
  setSizeFilter: (size: GallerySize | null, ...viewKey: [string | undefined] | []) => void;
  setAspectFilter: (aspect: string | null, ...viewKey: [string | undefined] | []) => void;
  setExtensionFilter: (extension: string | null, ...viewKey: [string | undefined] | []) => void;
  clearPicks: (...viewKey: [string | undefined] | []) => void;
  syncViewKey: (viewKey: string | undefined) => void;
  syncFolderQuery: (query: SyncedFolderQuery) => void;
}

function sameSize(a: GallerySize | null, b: GallerySize | null): boolean {
  if (a === b) return true;
  return Boolean(a && b && a.width === b.width && a.height === b.height);
}

function sameRanges(a: GalleryRanges, b: GalleryRanges): boolean {
  if (a === b) return true;
  const keysA = Object.keys(a) as Array<keyof GalleryRanges>;
  const keysB = Object.keys(b) as Array<keyof GalleryRanges>;
  if (keysA.length !== keysB.length) return false;
  return keysA.every((key) => {
    const left = a[key];
    const right = b[key];
    return left?.min === right?.min && left?.max === right?.max;
  });
}

export const useSearchFilterStore = create<SearchFilterStoreState>((set) => ({
  sessionHydrated: false,
  searchQuery: "",
  searchRegex: false,
  picksViewKey: undefined,
  sizeFilter: null,
  aspectFilter: null,
  extensionFilter: null,
  viewKey: undefined,
  filter: NO_GALLERY_FILTERS.filter,
  mediaTypeFilter: NO_GALLERY_FILTERS.mediaTypeFilter,
  fileFilter: NO_GALLERY_FILTERS.fileFilter,
  ranges: NO_GALLERY_FILTERS.ranges,
  sort: DEFAULT_SORT,

  setSearchQuery(value) {
    cacheGallerySessionQuery({ searchQuery: value });
    set((state) => {
      const searchRegex = state.sessionHydrated
        ? state.searchRegex
        : readGallerySessionQuery().searchRegex;
      return { searchQuery: value, searchRegex, sessionHydrated: true };
    });
  },

  setSearchRegex(value) {
    cacheGallerySessionQuery({ searchRegex: value });
    set((state) => {
      const searchQuery = state.sessionHydrated
        ? state.searchQuery
        : readGallerySessionQuery().searchQuery;
      return { searchQuery, searchRegex: value, sessionHydrated: true };
    });
  },

  setSizeFilter(size, ...viewKey) {
    set((state) => {
      const nextKey = viewKey.length > 0 ? viewKey[0] : state.picksViewKey;
      if (state.picksViewKey === nextKey && sameSize(state.sizeFilter, size)) return state;
      return { picksViewKey: nextKey, sizeFilter: size };
    });
  },

  setAspectFilter(aspect, ...viewKey) {
    set((state) => {
      const nextKey = viewKey.length > 0 ? viewKey[0] : state.picksViewKey;
      if (state.picksViewKey === nextKey && state.aspectFilter === aspect) return state;
      return { picksViewKey: nextKey, aspectFilter: aspect };
    });
  },

  setExtensionFilter(extension, ...viewKey) {
    set((state) => {
      const nextKey = viewKey.length > 0 ? viewKey[0] : state.picksViewKey;
      if (state.picksViewKey === nextKey && state.extensionFilter === extension) return state;
      return { picksViewKey: nextKey, extensionFilter: extension };
    });
  },

  clearPicks(...viewKey) {
    set((state) => {
      const nextKey = viewKey.length > 0 ? viewKey[0] : state.picksViewKey;
      if (
        state.picksViewKey === nextKey &&
        state.sizeFilter === null &&
        state.aspectFilter === null &&
        state.extensionFilter === null
      ) {
        return state;
      }
      return {
        picksViewKey: nextKey,
        sizeFilter: null,
        aspectFilter: null,
        extensionFilter: null,
      };
    });
  },

  syncViewKey(viewKey) {
    set((state) => {
      if (state.picksViewKey === viewKey) return state;
      return {
        picksViewKey: viewKey,
        sizeFilter: null,
        aspectFilter: null,
        extensionFilter: null,
      };
    });
  },

  syncFolderQuery(next) {
    set((state) => {
      if (
        state.viewKey === next.viewKey &&
        state.filter === next.filter &&
        state.mediaTypeFilter === next.mediaTypeFilter &&
        state.fileFilter === next.fileFilter &&
        state.sort === next.sort &&
        sameRanges(state.ranges, next.ranges)
      ) {
        return state;
      }
      return {
        viewKey: next.viewKey,
        filter: next.filter,
        mediaTypeFilter: next.mediaTypeFilter,
        fileFilter: next.fileFilter,
        ranges: next.ranges,
        sort: next.sort,
      };
    });
  },
}));

registerStoreReset(() => {
  useSearchFilterStore.setState({
    sessionHydrated: false,
    searchQuery: "",
    searchRegex: false,
    picksViewKey: undefined,
    sizeFilter: null,
    aspectFilter: null,
    extensionFilter: null,
    viewKey: undefined,
    filter: NO_GALLERY_FILTERS.filter,
    mediaTypeFilter: NO_GALLERY_FILTERS.mediaTypeFilter,
    fileFilter: NO_GALLERY_FILTERS.fileFilter,
    ranges: NO_GALLERY_FILTERS.ranges,
    sort: DEFAULT_SORT,
  });
});

export function useSearchQuery(): string {
  return useSearchFilterStore((state) =>
    state.sessionHydrated ? state.searchQuery : readGallerySessionQuery().searchQuery,
  );
}

export function useSearchRegex(): boolean {
  return useSearchFilterStore((state) =>
    state.sessionHydrated ? state.searchRegex : readGallerySessionQuery().searchRegex,
  );
}

export function useHasActiveSearch(): boolean {
  return useSearchFilterStore((state) => {
    const query = state.sessionHydrated ? state.searchQuery : readGallerySessionQuery().searchQuery;
    return query.trim().length > 0;
  });
}

export function useHasActiveFilters(): boolean {
  return useSearchFilterStore(
    (state) =>
      state.filter !== "all" ||
      state.mediaTypeFilter !== "all" ||
      state.fileFilter !== "all" ||
      hasActiveRanges(state.ranges) ||
      (state.picksViewKey === state.viewKey &&
        (state.sizeFilter !== null ||
          state.aspectFilter !== null ||
          state.extensionFilter !== null)),
  );
}
