import { useCallback } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { folderKey } from "@/features/folder/lib/folderPath";
import { DEFAULT_DISPLAY_MODE } from "@/features/gallery/lib/displayMode";
import { DEFAULT_SORT, type SortOption } from "@/features/gallery/lib/query";
import {
  NO_GALLERY_FILTERS,
  fetchGalleryView,
  readCachedGalleryView,
  updateGalleryView,
  type GalleryFilters,
  type GalleryView,
} from "@/features/gallery/preferences/galleryDisplayPreferences";
import { DEFAULT_STARRED_SORT, STARRED_VIEW_KEY } from "@/shared/constants";
import type { GalleryDisplayMode } from "@/shared/types";
import { mirroredPreference } from "@/shared/query/refreshPolicies";

const DEFAULT_VIEW: GalleryView = {
  mode: DEFAULT_DISPLAY_MODE,
  sort: DEFAULT_SORT,
  ...NO_GALLERY_FILTERS,
};

/** The Starred gallery lists the newest stars first until another sort is picked. */
const STARRED_DEFAULT_VIEW: GalleryView = { ...DEFAULT_VIEW, sort: DEFAULT_STARRED_SORT };

function defaultViewFor(folderPath: string | undefined): GalleryView {
  return folderPath === STARRED_VIEW_KEY ? STARRED_DEFAULT_VIEW : DEFAULT_VIEW;
}

/** A function reads the view as it is at call time, so two quick edits both land. */
export type FiltersUpdate =
  | Partial<GalleryFilters>
  | ((current: GalleryFilters) => Partial<GalleryFilters>);

export const ALL_GALLERY_VIEWS_KEY = ["gallery-view"] as const;
export const galleryViewKey = (folderPath: string) =>
  [...ALL_GALLERY_VIEWS_KEY, folderKey(folderPath)] as const;

// Ranges are objects: compared by value, so re-picking the same range saves nothing.
const sameChoice = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** Display mode, sort and filters, remembered per folder; cached folders paint at once. */
export function useGalleryView(folderPath: string | undefined) {
  const queryClient = useQueryClient();
  const path = folderPath ?? "";

  const { data } = useQuery({
    queryKey: galleryViewKey(path),
    queryFn: () => fetchGalleryView(path),
    enabled: Boolean(folderPath),
    ...mirroredPreference(() => readCachedGalleryView(folderPath) ?? undefined),
  });
  const view = (folderPath && data) || defaultViewFor(folderPath);

  const { mutate } = useMutation({
    // One save at a time, in pick order: the backend keeps whichever save reaches it last.
    scope: { id: ALL_GALLERY_VIEWS_KEY[0] },
    mutationFn: ({
      path,
      next,
      change,
    }: {
      path: string;
      next: GalleryView;
      change: Partial<GalleryView>;
    }) => updateGalleryView(path, next, change),
    onMutate: async ({ path, next }) => {
      await queryClient.cancelQueries({ queryKey: galleryViewKey(path) });
      queryClient.setQueryData(galleryViewKey(path), next);
    },
    // A reply confirms only the fields it changed that no later pick has changed again.
    // The choice stays applied and mirrored locally even when the save fails.
    onSuccess: (saved, { path, next, change }) => {
      queryClient.setQueryData<GalleryView>(galleryViewKey(path), (current) => {
        const shown = current ?? saved;
        const confirmed = Object.fromEntries(
          (Object.keys(change) as (keyof GalleryView)[])
            .filter((field) => sameChoice(shown[field], next[field]))
            .map((field) => [field, saved[field]]),
        ) as Partial<GalleryView>;
        return { ...shown, ...confirmed };
      });
    },
  });

  const change = useCallback(
    (update: Partial<GalleryView> | ((current: GalleryView) => Partial<GalleryView>)) => {
      if (!folderPath) return;
      // Read at call time: two quick changes must not overwrite each other's half.
      const current =
        queryClient.getQueryData<GalleryView>(galleryViewKey(folderPath)) ??
        defaultViewFor(folderPath);
      const partial = typeof update === "function" ? update(current) : update;
      const changed = Object.entries(partial).some(
        ([field, value]) => !sameChoice(value, current[field as keyof GalleryView]),
      );
      if (!changed) return;
      const next = { ...current, ...partial };
      // Shown at once, so a second change in the same tick builds on this one.
      queryClient.setQueryData(galleryViewKey(folderPath), next);
      mutate({ path: folderPath, next, change: partial });
    },
    [folderPath, mutate, queryClient],
  );

  const setDisplayMode = useCallback((mode: GalleryDisplayMode) => change({ mode }), [change]);
  const setSort = useCallback((sort: SortOption) => change({ sort }), [change]);
  const setFilters = useCallback((update: FiltersUpdate) => change(update), [change]);

  return {
    displayMode: view.mode,
    setDisplayMode,
    sort: view.sort,
    setSort,
    filter: view.filter,
    mediaTypeFilter: view.mediaTypeFilter,
    fileFilter: view.fileFilter,
    ranges: view.ranges,
    setFilters,
  };
}
