import { useCallback, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { HIDDEN_POLL_MS, VISIBLE_POLL_MS } from "@/entities/folder/useFolderChangeDetection";
import type { ListingPatch } from "@/entities/asset/model/folderItemPatch";
import { starredKeys, starredQueryOptions } from "@/entities/folder/starredQuery";
import { resolveFolderError, type FolderError } from "@/shared/api/http";
import { useServerEvent } from "@/shared/events/serverEvents";
import { useChanged } from "@/shared/hooks/useChanged";
import { useMountedRef } from "@/shared/hooks/useMountedRef";
import type { StarredResponse } from "@/shared/types";

/**
 * The Starred gallery's listing, read only while it is shown. No folder watch covers it, so it
 * polls like a folder, re-reads on return to the tab and whenever any tab changes a star.
 */
export function useStarredGallery(enabled: boolean) {
  const queryClient = useQueryClient();
  const mountedRef = useMountedRef();
  const [visibleRefreshCount, setVisibleRefreshCount] = useState(0);
  const [entering, setEntering] = useState(false);

  const query = useQuery({
    ...starredQueryOptions(),
    enabled,
    refetchInterval: () =>
      document.visibilityState === "visible" ? VISIBLE_POLL_MS : HIDDEN_POLL_MS,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: "always",
  });

  if (useChanged(enabled)) {
    setEntering(enabled && query.isFetching);
  }
  if (entering && (!enabled || !query.isFetching)) {
    setEntering(false);
  }

  const refresh = useCallback(async () => {
    setVisibleRefreshCount((count) => count + 1);
    try {
      await queryClient.invalidateQueries({ queryKey: starredKeys.listing, exact: true });
    } finally {
      if (mountedRef.current) {
        setVisibleRefreshCount((count) => Math.max(0, count - 1));
      }
    }
  }, [mountedRef, queryClient]);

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
  const hasVisibleRefresh = entering || visibleRefreshCount > 0;

  return {
    listing: query.data,
    loading,
    refreshing: enabled && query.isFetching && !loading && hasVisibleRefresh,
    error,
    refresh,
    patchListing,
  };
}
