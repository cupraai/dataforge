import { filterBySearch, sortGalleryItems, type SortOption } from "@/entities/folder/query";
import type { GalleryItem } from "@/shared/types";

export interface ModelQuery {
  searchQuery: string;
  searchRegex: boolean;
  /** Names a regex search matched, worked out in a worker; `null` tests the pattern here. */
  regexMatches?: ReadonlySet<string> | null;
  sort: SortOption;
}

/** Models match by file name; filters do not apply. */
export function processModels(models: readonly GalleryItem[], query: ModelQuery): GalleryItem[] {
  const searched = filterBySearch(
    [...models],
    query.searchQuery,
    query.searchRegex,
    query.regexMatches,
  );
  return sortGalleryItems(searched, query.sort);
}
