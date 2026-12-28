import { queryOptions } from "@tanstack/react-query";
import { FOLDER_STALE_MS } from "@/entities/folder/folderQuery";
import { fetchStarred } from "@/entities/folder/stars";

export const starredKeys = {
  listing: ["starred"] as const,
};

/** Every starred file; folder pushes do not reach it, so the view polls and re-reads on news. */
export function starredQueryOptions() {
  return queryOptions({
    queryKey: starredKeys.listing,
    queryFn: ({ signal }) => fetchStarred(signal),
    staleTime: FOLDER_STALE_MS,
    meta: { pushFed: true },
  });
}
