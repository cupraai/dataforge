import { useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { HIDDEN_POLL_MS, VISIBLE_POLL_MS } from "@/features/folder/hooks/useFolderChangeDetection";
import type { ListingPatch } from "@/features/gallery/lib/folderItemPatch";
import { starredKeys, starredQueryOptions } from "@/features/starred/lib/starredQuery";
import { resolveFolderError, type FolderError } from "@/shared/api/http";
import { useServerEvent } from "@/shared/events/serverEvents";
import type { StarredResponse } from "@/shared/types";

/**
 * The Starred gallery's listing, read only while it is shown. No folder watch covers it, so it
 * polls like a folder, re-reads on return to the tab and whenever any tab changes a star.
 */
export function useStarredGallery(enabled: boolean) {
  const queryClient = useQueryClient();
  const query = useQuery({
    ...starredQueryOptions(),
    enabled,
    refetchInterval: () =>
      document.visibilityState === "visible" ? VISIBLE_POLL_MS : HIDDEN_POLL_MS,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: "always",
  });

  const refresh = useCallback(
    () => queryClient.invalidateQueries({ queryKey: starredKeys.listing, exact: true }),
    [queryClient],
  );

  useServerEvent((event) => {
    if (event.type !== "stars") return;
    void queryClient.invalidateQueries({
      queryKey: starredKeys.listing,
      exact: true,
      refetchType: enabled ? "active" : "none",
    });
  });

  const patchListing = useCallback(
    (patch: ListingPatch) => {
      queryClient.setQueryData<StarredResponse>(
        starredKeys.listing,
        (listing) => listing && patch(listing),
      );
    },
    [queryClient],
  );

  const error: FolderError | null = query.isError ? resolveFolderError(query.error) : null;
  const loading = enabled && query.isPending && !query.isError;

  return {
    listing: query.data,
    loading,
    refreshing: enabled && query.isFetching && !loading,
    error,
    refresh,
    patchListing,
  };
}
