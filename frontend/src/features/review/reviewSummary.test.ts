import { describe, expect, it } from "vite-plus/test";
import { computeReviewSummary } from "@/features/review/reviewSummary";
import { HOME_PATH, mediaItem } from "@/test/fixtures";

describe("computeReviewSummary", () => {
  const issueItem = mediaItem("issue.png", HOME_PATH, {
    review: { has_issue_file: true, issue_fixes: ["Fix wording."] },
  });
  const pairedCandidate = mediaItem("paired.png", HOME_PATH, {
    candidate: { has_candidate: true, name: "paired.png" },
  });
  const plainItem = mediaItem("plain.png", HOME_PATH);
  const allItems = [issueItem, pairedCandidate, plainItem];

  it("includes orphaned staged candidates in folder counts and totalReviewCount", () => {
    const summary = computeReviewSummary(allItems, allItems, "name-asc", false, null, 2);

    expect(summary.counts).toEqual({
      issues: 1,
      quality: 0,
      duplicates: 0,
      candidates: 3,
    });
    expect(summary.totalReviewCount).toBe(4);
    expect(summary.folderReviewCount).toBeUndefined();
  });

  it("keeps orphans in folderReviewCount while narrowed by filter or selection", () => {
    const filtered = computeReviewSummary(allItems, [issueItem], "name-asc", true, null, 1);

    expect(filtered.counts).toEqual({
      issues: 1,
      quality: 0,
      duplicates: 0,
      candidates: 0,
    });
    expect(filtered.totalReviewCount).toBe(1);
    expect(filtered.folderReviewCount).toBe(3);

    const selected = computeReviewSummary(
      allItems,
      allItems,
      "name-asc",
      false,
      new Set([pairedCandidate.file.path]),
      1,
    );

    expect(selected.counts.candidates).toBe(1);
    expect(selected.totalReviewCount).toBe(1);
    expect(selected.folderReviewCount).toBe(3);
  });
});
