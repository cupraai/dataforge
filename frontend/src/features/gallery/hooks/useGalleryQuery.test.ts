import { useCallback, useState } from "react";
import { act, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import { REGEX_SEARCH_BUDGET_MS } from "./useRegexSearch";
import { FILTER_OPTIONS } from "@/features/gallery/lib/filters";
import { DEFAULT_SORT, type SortOption } from "@/features/gallery/lib/query";
import {
  NO_GALLERY_FILTERS,
  type GalleryFilters,
} from "@/features/gallery/preferences/galleryDisplayPreferences";
import { useGalleryQuery } from "./useGalleryQuery";
import type { FiltersUpdate } from "./useGalleryView";
import type { GalleryItem } from "@/shared/types";
import { renderHookWithQueryClient } from "@/test/queryClient";

function item(
  name: string,
  mediaType: GalleryItem["media_type"],
  hasDescription: boolean,
  hasIssue: boolean,
  hasDuplicate = false,
  hasCandidate = false,
): GalleryItem {
  return {
    name,
    path: `C:\\Photos\\${name}`,
    description: hasDescription ? "caption" : null,
    has_description: hasDescription,
    has_caption_file: hasDescription,
    issue_fixes: hasIssue ? ["Mention the mountain peak."] : [],
    rule_findings: [],
    has_issue_file: hasIssue,
    has_duplicate_file: hasDuplicate,
    quality_findings: [],
    has_backup: false,
    has_candidate: hasCandidate,
    has_watermarked_copy: false,
    caption_status: hasDescription ? "text" : "none",
    media_type: mediaType,
  };
}

const items = [
  item("a.png", "image", true, true),
  item("b.jpg", "image", false, false),
  item("c.mp4", "video", true, false),
  item("d.mp4", "video", false, false),
];

/** Crosses all three axes; `shot` mixes duplicates and non-duplicates so a miss still fails. */
const crossItems = [
  item("dup-uncap-shot.png", "image", false, false, true),
  item("dup-cap-shot.png", "image", true, false, true),
  item("plain-uncap-shot.png", "image", false, false, false),
  item("dup-cap-shot.mp4", "video", true, false, true),
  item("plain-issue-shot.mp4", "video", true, true, false),
  item("other.png", "image", true, false, false),
];

const candidateItems = [
  item("cand-uncap-shot.png", "image", false, false, false, true),
  item("cand-cap-shot.png", "image", true, false, false, true),
  item("plain-uncap-shot.png", "image", false, false, false, false),
  item("cand-cap-shot.mp4", "video", true, false, false, true),
  item("plain-issue-shot.mp4", "video", true, true, false, false),
  item("other.png", "image", true, false, false, false),
];

/** The sort is the folder's, saved by `useGalleryView`; these tests only read it. */
const ignoreSort = (_sort: SortOption) => {};

/** The filters are the folder's too; plain state stands in for `useGalleryView`. */
function useQueryInFolder(entries: GalleryItem[], sort: SortOption = DEFAULT_SORT) {
  const [filters, setFilterState] = useState<GalleryFilters>(NO_GALLERY_FILTERS);
  const setFilters = useCallback(
    (update: FiltersUpdate) =>
      setFilterState((current) => ({
        ...current,
        ...(typeof update === "function" ? update(current) : update),
      })),
    [],
  );
  return useGalleryQuery(entries, { sort, setSort: ignoreSort, ...filters, setFilters });
}

describe("useGalleryQuery", () => {
  it("orders by the folder's sort and follows a change to it", () => {
    const { result, rerender } = renderHookWithQueryClient(
      ({ sort }: { sort: SortOption }) => useQueryInFolder(items, sort),
      { initialProps: { sort: "name-asc" as SortOption } },
    );

    expect(result.current.filteredItems.map((entry) => entry.name)).toEqual([
      "a.png",
      "b.jpg",
      "c.mp4",
      "d.mp4",
    ]);

    rerender({ sort: "name-desc" });

    expect(result.current.sort).toBe("name-desc");
    expect(result.current.filteredItems[0]?.name).toBe("d.mp4");
  });

  it("scopes caption filter counts by the active media type filter", () => {
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(items));

    expect(result.current.filterCounts).toEqual({
      all: 4,
      captioned: 2,
      issue: 1,
      uncaptioned: 2,
    });

    act(() => {
      result.current.setMediaTypeFilter("video");
    });

    expect(result.current.filterCounts).toEqual({
      all: 2,
      captioned: 1,
      issue: 0,
      uncaptioned: 1,
    });
  });

  it("scopes media type filter counts by the active caption filter", () => {
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(items));

    expect(result.current.mediaTypeFilterCounts).toEqual({
      all: 4,
      image: 2,
      video: 2,
      audio: 0,
    });

    act(() => {
      result.current.setFilter("captioned");
    });

    expect(result.current.mediaTypeFilterCounts).toEqual({
      all: 2,
      image: 1,
      video: 1,
      audio: 0,
    });
  });

  it("returns filter empty state when caption filters match no items", () => {
    const uncaptionedItems = [
      item("b.jpg", "image", false, false),
      item("d.mp4", "video", false, false),
    ];
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(uncaptionedItems));

    act(() => {
      result.current.setFilter("captioned");
    });

    expect(result.current.filteredItems).toHaveLength(0);
    expect(result.current.filterEmptyState.title).toBe("No captioned files");
  });

  it("returns media-type empty state when the folder has no videos", () => {
    const imageOnlyItems = [
      item("a.png", "image", true, false),
      item("b.jpg", "image", false, false),
    ];
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(imageOnlyItems));

    act(() => {
      result.current.setMediaTypeFilter("video");
    });

    expect(result.current.filteredItems).toHaveLength(0);
    expect(result.current.filterEmptyState.title).toBe("No videos");
  });

  it("scopes caption filter counts by the active search query", () => {
    const issueItems = [
      item("wide-414w-2x.png", "image", true, true),
      item("wide-414w-2x-alt.png", "image", true, true),
      item("plain-pre.png", "image", true, true),
      item("clean.png", "image", true, false),
    ];
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(issueItems));

    expect(result.current.filterCounts.issue).toBe(3);

    act(() => {
      result.current.setSearchQuery("414w");
    });

    expect(result.current.filterCounts).toEqual({
      all: 2,
      captioned: 2,
      issue: 2,
      uncaptioned: 0,
    });
    expect(result.current.filteredItems).toHaveLength(2);
  });

  it("reports active filters when search or filter state narrows the gallery", () => {
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(items));

    expect(result.current.hasActiveFilters).toBe(false);
    expect(result.current.hasActiveSearch).toBe(false);

    act(() => {
      result.current.setMediaTypeFilter("video");
    });

    expect(result.current.hasActiveFilters).toBe(true);

    act(() => {
      result.current.setSearchQuery("a.png");
    });

    expect(result.current.hasActiveSearch).toBe(true);
  });

  it("counts duplicates as its own axis", () => {
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(crossItems));

    expect(result.current.fileFilterCounts.duplicates).toBe(3);
    expect(result.current.fileFilter).toBe("all");
  });

  it("narrows the gallery to duplicates and back", () => {
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(crossItems));

    act(() => {
      result.current.setFileFilter("duplicates");
    });

    expect(result.current.filteredItems.map((entry) => entry.name)).toEqual([
      "dup-cap-shot.mp4",
      "dup-cap-shot.png",
      "dup-uncap-shot.png",
    ]);

    act(() => {
      result.current.setFileFilter("all");
    });

    expect(result.current.filteredItems).toHaveLength(6);
  });

  it("combines duplicates with the caption filter", () => {
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(crossItems));

    act(() => {
      result.current.setFileFilter("duplicates");
    });
    act(() => {
      result.current.setFilter("uncaptioned");
    });

    expect(result.current.filter).toBe("uncaptioned");
    expect(result.current.fileFilter).toBe("duplicates");
    expect(result.current.filteredItems.map((entry) => entry.name)).toEqual(["dup-uncap-shot.png"]);
  });

  it("clears all three filter axes at once but leaves the search alone", () => {
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(crossItems));

    act(() => {
      result.current.setMediaTypeFilter("image");
      result.current.setFilter("uncaptioned");
      result.current.setFileFilter("duplicates");
      result.current.setSearchQuery("shot");
    });

    expect(result.current.hasActiveFilters).toBe(true);

    act(() => {
      result.current.resetFilters();
    });

    expect(result.current.mediaTypeFilter).toBe("all");
    expect(result.current.filter).toBe("all");
    expect(result.current.fileFilter).toBe("all");
    expect(result.current.hasActiveFilters).toBe(false);

    // Search is its own control with its own clear button.
    expect(result.current.searchQuery).toBe("shot");
    expect(result.current.hasActiveSearch).toBe(true);
  });

  it("hands every filter to the folder, and resets them in one save", () => {
    const setFilters = vi.fn<(update: FiltersUpdate) => void>();
    const { result } = renderHookWithQueryClient(() =>
      useGalleryQuery(crossItems, {
        sort: DEFAULT_SORT,
        setSort: ignoreSort,
        ...NO_GALLERY_FILTERS,
        fileFilter: "duplicates",
        setFilters,
      }),
    );

    act(() => result.current.setFilter("uncaptioned"));
    expect(setFilters).toHaveBeenLastCalledWith({ filter: "uncaptioned" });
    act(() => result.current.setMediaTypeFilter("video"));
    expect(setFilters).toHaveBeenLastCalledWith({ mediaTypeFilter: "video" });
    act(() => result.current.setFileFilter("not-quality"));
    expect(setFilters).toHaveBeenLastCalledWith({ fileFilter: "not-quality" });

    act(() => result.current.resetFilters());
    expect(setFilters).toHaveBeenLastCalledWith(NO_GALLERY_FILTERS);
  });

  it("edits one range from the folder's latest ranges, so quick edits both land", () => {
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(crossItems));

    act(() => {
      result.current.setRange("megapixels", { min: 1 });
      result.current.setRange("duration", { max: 4 });
    });

    expect(result.current.ranges).toEqual({ megapixels: { min: 1 }, duration: { max: 4 } });
  });

  it("narrows the gallery and every menu count by a range", () => {
    const clips = [
      { ...item("short.mp4", "video", true, false), duration: 1 },
      { ...item("mid.mp4", "video", false, false), duration: 3 },
      { ...item("long.mp4", "video", true, false), duration: 9 },
      item("still.png", "image", true, false),
    ];
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(clips));

    act(() => {
      result.current.setRange("duration", { min: 2, max: 10 });
    });

    expect(result.current.filteredItems.map((entry) => entry.name).sort()).toEqual([
      "long.mp4",
      "mid.mp4",
    ]);
    expect(result.current.hasActiveFilters).toBe(true);
    expect(result.current.filterCounts).toMatchObject({ all: 2, captioned: 1, uncaptioned: 1 });
    expect(result.current.mediaTypeFilterCounts).toMatchObject({ all: 2, image: 0, video: 2 });
    expect(result.current.fileFilterCounts.all).toBe(2);
    expect(result.current.ranges).toEqual({ duration: { min: 2, max: 10 } });

    act(() => {
      result.current.setRange("duration", null);
    });

    expect(result.current.filteredItems).toHaveLength(4);
    expect(result.current.hasActiveFilters).toBe(false);
  });

  it("clears ranges with the other filters, leaving the search", () => {
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(crossItems));

    act(() => {
      result.current.setRange("megapixels", { min: 1 });
      result.current.setSearchQuery("shot");
    });
    act(() => {
      result.current.resetFilters();
    });

    expect(result.current.ranges).toEqual({});
    expect(result.current.searchQuery).toBe("shot");
  });

  it("treats duplicates as an active filter on its own", () => {
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(crossItems));

    act(() => {
      result.current.setFileFilter("duplicates");
    });

    expect(result.current.hasActiveFilters).toBe(true);
  });

  it("scopes caption counts by the duplicates toggle", () => {
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(crossItems));

    expect(result.current.filterCounts).toEqual({
      all: 6,
      captioned: 4,
      issue: 1,
      uncaptioned: 2,
    });

    act(() => {
      result.current.setFileFilter("duplicates");
    });

    expect(result.current.filterCounts).toEqual({
      all: 3,
      captioned: 2,
      issue: 0,
      uncaptioned: 1,
    });
  });

  it("scopes media type counts by the duplicates toggle", () => {
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(crossItems));

    act(() => {
      result.current.setFileFilter("duplicates");
    });

    expect(result.current.mediaTypeFilterCounts).toEqual({ all: 3, image: 2, video: 1, audio: 0 });
  });

  it("scopes the duplicate count by the caption filter and media type", () => {
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(crossItems));

    act(() => {
      result.current.setFilter("uncaptioned");
    });

    expect(result.current.fileFilterCounts.duplicates).toBe(1);

    act(() => {
      result.current.setFilter("captioned");
      result.current.setMediaTypeFilter("video");
    });

    expect(result.current.fileFilterCounts.duplicates).toBe(1);
  });

  // Measured with the toggle off: the number beside it is what turning it on would find.
  it("holds the duplicate count steady while duplicates is on", () => {
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(crossItems));

    act(() => {
      result.current.setFileFilter("duplicates");
    });

    expect(result.current.fileFilterCounts.duplicates).toBe(3);
  });

  it("blames the combination when duplicates and a caption filter agree on nothing", () => {
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(crossItems));

    act(() => {
      result.current.setFileFilter("duplicates");
    });
    act(() => {
      result.current.setFilter("issue");
    });

    expect(result.current.filteredItems).toHaveLength(0);
    expect(result.current.filterEmptyState.title).toBe("No matching duplicates");
  });

  it("reports an absence of duplicates when duplicates is the only filter", () => {
    const noDuplicates = [
      item("a.png", "image", true, false),
      item("b.jpg", "image", false, false),
    ];
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(noDuplicates));

    act(() => {
      result.current.setFileFilter("duplicates");
    });

    expect(result.current.filteredItems).toHaveLength(0);
    expect(result.current.filterEmptyState.title).toBe("No duplicates");
  });

  it("keeps every caption count equal to what selecting it yields", () => {
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(crossItems));

    act(() => {
      result.current.setFileFilter("duplicates");
    });
    act(() => {
      result.current.setSearchQuery("shot");
    });

    const counts = result.current.filterCounts;

    for (const option of FILTER_OPTIONS) {
      act(() => {
        result.current.setFilter(option.value);
      });

      expect(result.current.filteredItems).toHaveLength(counts[option.value]);
      expect(result.current.filterCounts).toEqual(counts);
    }
  });

  it("keeps the duplicate count equal to what turning it on yields", () => {
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(crossItems));

    act(() => {
      result.current.setFilter("captioned");
    });
    act(() => {
      result.current.setSearchQuery("shot");
    });

    const expected = result.current.fileFilterCounts.duplicates;

    act(() => {
      result.current.setFileFilter("duplicates");
    });

    expect(result.current.filteredItems).toHaveLength(expected);
  });

  it("counts candidates as their own axis", () => {
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(candidateItems));

    expect(result.current.fileFilterCounts.candidates).toBe(3);
    expect(result.current.fileFilter).toBe("all");
  });

  it("narrows the gallery to candidates and back", () => {
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(candidateItems));

    act(() => {
      result.current.setFileFilter("candidates");
    });

    expect(result.current.filteredItems.map((entry) => entry.name)).toEqual([
      "cand-cap-shot.mp4",
      "cand-cap-shot.png",
      "cand-uncap-shot.png",
    ]);

    act(() => {
      result.current.setFileFilter("all");
    });

    expect(result.current.filteredItems).toHaveLength(6);
  });

  it("combines candidates with the caption filter", () => {
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(candidateItems));

    act(() => {
      result.current.setFileFilter("candidates");
    });
    act(() => {
      result.current.setFilter("uncaptioned");
    });

    expect(result.current.filter).toBe("uncaptioned");
    expect(result.current.fileFilter).toBe("candidates");
    expect(result.current.filteredItems.map((entry) => entry.name)).toEqual([
      "cand-uncap-shot.png",
    ]);
  });

  it("replaces duplicates when candidates is picked", () => {
    const mixed = [
      item("both.png", "image", true, false, true, true),
      item("dup-only.png", "image", true, false, true, false),
      item("cand-only.png", "image", true, false, false, true),
    ];
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(mixed));

    act(() => {
      result.current.setFileFilter("duplicates");
    });

    expect(result.current.filteredItems.map((entry) => entry.name)).toEqual([
      "both.png",
      "dup-only.png",
    ]);

    act(() => {
      result.current.setFileFilter("candidates");
    });

    expect(result.current.fileFilter).toBe("candidates");
    expect(result.current.filteredItems.map((entry) => entry.name)).toEqual([
      "both.png",
      "cand-only.png",
    ]);
  });

  it("treats candidates as an active filter on its own", () => {
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(candidateItems));

    act(() => {
      result.current.setFileFilter("candidates");
    });

    expect(result.current.hasActiveFilters).toBe(true);
  });

  it("scopes caption counts by the candidates filter", () => {
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(candidateItems));

    expect(result.current.filterCounts).toEqual({
      all: 6,
      captioned: 4,
      issue: 1,
      uncaptioned: 2,
    });

    act(() => {
      result.current.setFileFilter("candidates");
    });

    expect(result.current.filterCounts).toEqual({
      all: 3,
      captioned: 2,
      issue: 0,
      uncaptioned: 1,
    });
  });

  it("scopes the candidate count by the caption filter and media type", () => {
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(candidateItems));

    act(() => {
      result.current.setFilter("uncaptioned");
    });

    expect(result.current.fileFilterCounts.candidates).toBe(1);

    act(() => {
      result.current.setFilter("captioned");
      result.current.setMediaTypeFilter("video");
    });

    expect(result.current.fileFilterCounts.candidates).toBe(1);
  });

  it("holds the candidate count steady while candidates is on", () => {
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(candidateItems));

    act(() => {
      result.current.setFileFilter("candidates");
    });

    expect(result.current.fileFilterCounts.candidates).toBe(3);
  });

  it("blames the combination when candidates and a caption filter agree on nothing", () => {
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(candidateItems));

    act(() => {
      result.current.setFileFilter("candidates");
    });
    act(() => {
      result.current.setFilter("issue");
    });

    expect(result.current.filteredItems).toHaveLength(0);
    expect(result.current.filterEmptyState.title).toBe("No matching candidates");
  });

  it("reports an absence of candidates when that is the only filter", () => {
    const noCandidates = [
      item("a.png", "image", true, false),
      item("b.jpg", "image", false, false),
    ];
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(noCandidates));

    act(() => {
      result.current.setFileFilter("candidates");
    });

    expect(result.current.filteredItems).toHaveLength(0);
    expect(result.current.filterEmptyState.title).toBe("No candidates");
  });

  it("keeps the candidate count equal to what turning it on yields", () => {
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(candidateItems));

    act(() => {
      result.current.setFilter("captioned");
    });
    act(() => {
      result.current.setSearchQuery("shot");
    });

    const expected = result.current.fileFilterCounts.candidates;

    act(() => {
      result.current.setFileFilter("candidates");
    });

    expect(result.current.filteredItems).toHaveLength(expected);
  });
});

describe("useGalleryQuery regex search", () => {
  it("matches nothing for an invalid pattern and says so until it compiles", () => {
    const { result } = renderHookWithQueryClient(() => useQueryInFolder(items));

    act(() => {
      result.current.setSearchRegex(true);
      result.current.setSearchQuery("a[");
    });
    expect(result.current.filteredItems).toEqual([]);
    expect(result.current.filterEmptyState?.title).toBe("Invalid regular expression");

    act(() => {
      result.current.setSearchQuery("a[.]png");
    });
    expect(result.current.filteredItems.map((entry) => entry.name)).toEqual(["a.png"]);
    expect(result.current.filterEmptyState?.title).not.toBe("Invalid regular expression");
  });

  it("shows nothing for a pattern that runs out of time, and says why", async () => {
    // A worker that never answers, as one stuck backtracking would not.
    class SilentWorker {
      addEventListener() {}
      removeEventListener() {}
      postMessage() {}
      terminate() {}
    }
    vi.stubGlobal("Worker", SilentWorker);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { result } = renderHookWithQueryClient(() => useQueryInFolder(items));
      act(() => {
        result.current.setSearchRegex(true);
        result.current.setSearchQuery("^(a|aa)+$");
      });

      await act(() => vi.advanceTimersByTimeAsync(REGEX_SEARCH_BUDGET_MS));

      await waitFor(() => expect(result.current.filterEmptyState?.title).toBe("Pattern too slow"));
      expect(result.current.filteredItems).toEqual([]);
      expect(result.current.highlightQuery).toBe("");
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});
