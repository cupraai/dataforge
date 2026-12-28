import { countCandidates } from "@/entities/asset/model/candidateReview";
import { countDuplicateGroups } from "@/entities/asset/model/duplicates";
import { countResolvableIssues } from "@/entities/asset/model/issues";
import { countQualityFindings } from "@/entities/asset/model/quality";
import { sortGalleryItems, type SortOption } from "@/entities/folder/query";
import { reviewScopeFor, type ReviewScope } from "@/entities/folder/reviewScope";
import type { GalleryItem } from "@/shared/types";

export interface ReviewCounts {
  issues: number;
  quality: number;
  duplicates: number;
  candidates: number;
}

export interface ReviewSummary {
  orderedItems: GalleryItem[];
  reviewItems: GalleryItem[];
  reviewPaths: Set<string> | null;
  reviewScope: ReviewScope;
  counts: ReviewCounts;
  totalReviewCount: number;
  folderReviewCount: number | undefined;
}

/**
 * Computes review ordering, scope, and counts for the active view.
 * Follows the job scope rule: active selection, else narrowed view, else whole folder.
 */
export function computeReviewSummary(
  items: readonly GalleryItem[],
  filteredItems: readonly GalleryItem[],
  sort: SortOption,
  narrowed: boolean,
  selectedPaths: Set<string> | null,
): ReviewSummary {
  const reviewScope = reviewScopeFor(
    selectedPaths?.size ?? 0,
    narrowed,
    filteredItems.length,
    items.length,
  );
  const reviewPaths =
    selectedPaths ?? (narrowed ? new Set(filteredItems.map((item) => item.file.path)) : null);
  const orderedItems = sortGalleryItems([...items], sort);
  const reviewItems = reviewPaths
    ? orderedItems.filter((item) => reviewPaths.has(item.file.path))
    : orderedItems;

  const issues = countResolvableIssues(reviewItems);
  const duplicates = countDuplicateGroups(reviewItems);
  const quality = countQualityFindings(reviewItems);
  const candidates = countCandidates(reviewItems);
  const totalReviewCount = issues + quality + duplicates + candidates;

  let folderReviewCount: number | undefined;
  if (reviewPaths) {
    const all =
      countResolvableIssues([...items]) +
      countQualityFindings([...items]) +
      countDuplicateGroups([...items]) +
      countCandidates([...items]);
    if (all > totalReviewCount) folderReviewCount = all;
  }

  return {
    orderedItems,
    reviewItems,
    reviewPaths,
    reviewScope,
    counts: { issues, quality, duplicates, candidates },
    totalReviewCount,
    folderReviewCount,
  };
}
