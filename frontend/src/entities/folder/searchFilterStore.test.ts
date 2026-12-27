import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import { cacheGallerySessionQuery, readGallerySessionQuery } from "./sessionPreferences";
import {
  useHasActiveFilters,
  useHasActiveSearch,
  useSearchFilterStore,
  useSearchQuery,
  useSearchRegex,
} from "./searchFilterStore";

describe("searchFilterStore", () => {
  it("hydrates lazily from sessionStorage and persists search updates", () => {
    cacheGallerySessionQuery({ searchQuery: "alpine", searchRegex: true });

    const { result } = renderHook(() => ({
      query: useSearchQuery(),
      regex: useSearchRegex(),
      hasSearch: useHasActiveSearch(),
    }));

    expect(result.current).toEqual({ query: "alpine", regex: true, hasSearch: true });

    act(() => {
      useSearchFilterStore.getState().setSearchQuery("lake");
    });

    expect(result.current.query).toBe("lake");
    expect(readGallerySessionQuery()).toEqual({ searchQuery: "lake", searchRegex: true });

    act(() => {
      useSearchFilterStore.getState().setSearchRegex(false);
    });
    expect(readGallerySessionQuery()).toEqual({ searchQuery: "lake", searchRegex: false });
  });

  it("shares active filter state across views and clears ephemeral picks on view change", () => {
    const { result } = renderHook(() => useHasActiveFilters());
    expect(result.current).toBe(false);

    act(() => {
      useSearchFilterStore.getState().syncViewKey("/photos/a");
      useSearchFilterStore.getState().syncFolderQuery({
        viewKey: "/photos/a",
        filter: "all",
        mediaTypeFilter: "all",
        fileFilter: "all",
        ranges: {},
        sort: "date-desc",
      });
      useSearchFilterStore.getState().setSizeFilter({ width: 1920, height: 1080 }, "/photos/a");
    });
    expect(result.current).toBe(true);

    // Navigating to a different folder clears the ephemeral Statistics pick.
    act(() => {
      useSearchFilterStore.getState().syncViewKey("/photos/b");
      useSearchFilterStore.getState().syncFolderQuery({
        viewKey: "/photos/b",
        filter: "all",
        mediaTypeFilter: "all",
        fileFilter: "all",
        ranges: {},
        sort: "date-desc",
      });
    });
    expect(useSearchFilterStore.getState().sizeFilter).toBeNull();
    expect(result.current).toBe(false);

    // Folder filter changes are reflected for Review and Statistics subscribers.
    act(() => {
      useSearchFilterStore.getState().syncFolderQuery({
        viewKey: "/photos/b",
        filter: "uncaptioned",
        mediaTypeFilter: "all",
        fileFilter: "all",
        ranges: {},
        sort: "date-desc",
      });
    });
    expect(result.current).toBe(true);
  });
});
