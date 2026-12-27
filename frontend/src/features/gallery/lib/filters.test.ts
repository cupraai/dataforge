import { describe, expect, it } from "vite-plus/test";
import {
  iconCircleCheck,
  iconImage,
  iconMessageSquareCheck,
  iconMessageSquareDashed,
  iconMessageSquareWarning,
  iconSearch,
  iconVideo,
  iconAudioLines,
} from "@/shared/icons";
import { FILTER_OPTIONS, getFilterEmptyState } from "./filters";

const baseOptions = {
  filter: "all" as const,
  mediaTypeFilter: "all" as const,
  fileFilter: "all" as const,
  searchQuery: "",
  hasFilterMatches: false,
  imageCount: 3,
  videoCount: 1,
  audioCount: 2,
  totalCount: 6,
};

describe("getFilterEmptyState", () => {
  it("names an invalid regular expression instead of reporting a miss", () => {
    const state = getFilterEmptyState({
      ...baseOptions,
      searchQuery: "[",
      searchError: "Unterminated character class",
      hasFilterMatches: true,
    });

    expect(state.title).toBe("Invalid regular expression");
    expect(state.description).toContain("Unterminated character class");
  });

  it("describes active search misses", () => {
    const state = getFilterEmptyState({
      ...baseOptions,
      searchQuery: "sunset",
      hasFilterMatches: true,
    });

    expect(state.icon).toBe(iconSearch);
    expect(state.title).toBe("No files match");
    expect(state.description).toBe("6 files are hidden by the search or filters.");
    expect(state.variant).toBe("muted");
  });

  it("describes folders without videos", () => {
    const state = getFilterEmptyState({
      ...baseOptions,
      mediaTypeFilter: "video",
      videoCount: 0,
    });

    expect(state.icon).toBe(iconVideo);
    expect(state.title).toBe("No videos");
    expect(state.variant).toBe("muted");
  });

  it("describes folders without audio", () => {
    const state = getFilterEmptyState({
      ...baseOptions,
      mediaTypeFilter: "audio",
      audioCount: 0,
    });

    expect(state.icon).toBe(iconAudioLines);
    expect(state.title).toBe("No audio");
    expect(state.variant).toBe("muted");
  });

  it("describes folders without images", () => {
    const state = getFilterEmptyState({
      ...baseOptions,
      mediaTypeFilter: "image",
      imageCount: 0,
    });

    expect(state.icon).toBe(iconImage);
    expect(state.title).toBe("No images");
    expect(state.variant).toBe("muted");
  });

  it("celebrates when every file is captioned on the missing filter", () => {
    const state = getFilterEmptyState({
      ...baseOptions,
      filter: "uncaptioned",
    });

    expect(state.icon).toBe(iconCircleCheck);
    expect(state.title).toBe("All files captioned");
    expect(state.variant).toBe("success");
  });

  it("does not celebrate whole-folder coverage when a media type filter is also active", () => {
    const state = getFilterEmptyState({
      ...baseOptions,
      filter: "uncaptioned",
      mediaTypeFilter: "video",
    });

    expect(state.title).toBe("No uncaptioned matches");
    expect(state.variant).toBe("muted");
  });

  it("uses message-square variants across caption status filters", () => {
    const byValue = Object.fromEntries(FILTER_OPTIONS.map((option) => [option.value, option.icon]));
    expect(byValue.captioned).toBe(iconMessageSquareCheck);
    expect(byValue.issue).toBe(iconMessageSquareWarning);
    expect(byValue.uncaptioned).toBe(iconMessageSquareDashed);
  });

  it("describes an empty captioned filter", () => {
    const state = getFilterEmptyState({
      ...baseOptions,
      filter: "captioned",
    });

    expect(state.icon).toBe(iconMessageSquareDashed);
    expect(state.title).toBe("No captioned files");
    expect(state.variant).toBe("default");
  });

  it("celebrates a folder with no duplicates", () => {
    const state = getFilterEmptyState({
      ...baseOptions,
      fileFilter: "duplicates",
    });

    expect(state.icon).toBe(iconCircleCheck);
    expect(state.title).toBe("No duplicates");
    expect(state.variant).toBe("success");
  });

  // "All files captioned" or "No duplicates" would lie when a range is what hides the files.
  it("blames the ranges rather than claiming the folder has none", () => {
    for (const filters of [
      { filter: "uncaptioned" as const },
      { fileFilter: "duplicates" as const },
    ]) {
      const state = getFilterEmptyState({ ...baseOptions, ...filters, hasRanges: true });

      expect(state.title).toBe("No files match");
      expect(state.variant).toBe("muted");
    }
  });

  // "No duplicates" would lie: the folder may have them, just none the caption filter keeps.
  it("blames the combination when duplicates and a caption filter are both active", () => {
    const state = getFilterEmptyState({
      ...baseOptions,
      fileFilter: "duplicates",
      filter: "uncaptioned",
    });

    expect(state.title).toBe("No matching duplicates");
    expect(state.description).toContain("caption filter");
    expect(state.variant).toBe("muted");
  });

  // Nothing to celebrate: an unedited folder is the normal state, not a job finished.
  it("states a folder with no edited files plainly", () => {
    const state = getFilterEmptyState({
      ...baseOptions,
      fileFilter: "edited",
    });

    expect(state.title).toBe("No edited files");
    expect(state.variant).toBe("muted");
  });

  it("blames the combination when edited files and a caption filter are both active", () => {
    const state = getFilterEmptyState({
      ...baseOptions,
      fileFilter: "edited",
      filter: "uncaptioned",
    });

    expect(state.title).toBe("No matching edited files");
    expect(state.description).toContain("caption filter");
    expect(state.variant).toBe("muted");
  });

  it("states a folder where every file is edited plainly", () => {
    const state = getFilterEmptyState({
      ...baseOptions,
      fileFilter: "not-edited",
    });

    expect(state.title).toBe("No unedited files");
    expect(state.variant).toBe("muted");
  });

  it("celebrates a folder where every file has a watermarked copy", () => {
    const state = getFilterEmptyState({
      ...baseOptions,
      fileFilter: "not-watermarked",
    });

    expect(state.title).toBe("All files watermarked");
    expect(state.variant).toBe("success");
  });

  it("celebrates a folder with no candidates", () => {
    const state = getFilterEmptyState({
      ...baseOptions,
      fileFilter: "candidates",
    });

    expect(state.icon).toBe(iconCircleCheck);
    expect(state.title).toBe("No candidates");
    expect(state.variant).toBe("success");
  });

  it("blames the combination when candidates and a caption filter are both active", () => {
    const state = getFilterEmptyState({
      ...baseOptions,
      fileFilter: "candidates",
      filter: "uncaptioned",
    });

    expect(state.title).toBe("No matching candidates");
    expect(state.description).toContain("caption filter");
    expect(state.variant).toBe("muted");
  });

  it("reports a missing media type ahead of the file filter", () => {
    const state = getFilterEmptyState({
      ...baseOptions,
      fileFilter: "duplicates",
      mediaTypeFilter: "video",
      videoCount: 0,
    });

    expect(state.title).toBe("No videos");
  });

  it("falls back to a generic no-matches state", () => {
    const state = getFilterEmptyState({
      ...baseOptions,
      hasFilterMatches: true,
    });

    expect(state.title).toBe("No files match");
    expect(state.variant).toBe("muted");
  });

  it("treats active search in an empty folder as generic no-matches", () => {
    const state = getFilterEmptyState({
      ...baseOptions,
      imageCount: 0,
      videoCount: 0,
      searchQuery: "sunset",
      hasFilterMatches: false,
    });

    expect(state.title).toBe("No files match");
  });
});
