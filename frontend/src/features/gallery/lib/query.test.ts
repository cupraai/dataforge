import { describe, expect, it } from "vite-plus/test";
import {
  FILE_FILTER_KINDS,
  applyFileFilter,
  applyItemFilter,
  applyMediaTypeFilter,
  applyRanges,
  countCaptioned,
  countFileFilters,
  countMediaType,
  filterBySearch,
  filterSubfoldersBySearch,
  formatRange,
  parseSortOption,
  processGalleryItems,
  searchRegexError,
  sortGalleryItems,
  sortOptionLabel,
  type MediaTypeFilter,
  type SortOption,
} from "./query";
import type { GalleryItem, Subfolder } from "@/shared/types";

function folder(name: string): Subfolder {
  return {
    name,
    path: `C:\\Photos\\${name}`,
    hidden: false,
    file_count: 0,
    captioned_count: 0,
    issue_count: 0,
    cover: [],
  };
}

function item(
  name: string,
  mediaType: GalleryItem["media_type"],
  overrides: Partial<GalleryItem> = {},
): GalleryItem {
  return {
    name,
    path: `C:\\Photos\\${name}`,
    description: null,
    has_description: false,
    has_caption_file: false,
    issue_fixes: [],
    rule_findings: [],
    has_issue_file: false,
    has_duplicate_file: false,
    quality_findings: [],
    has_backup: false,
    has_candidate: false,
    has_watermarked_copy: false,
    caption_status: "none",
    media_type: mediaType,
    ...overrides,
  };
}

describe("applyMediaTypeFilter", () => {
  const items = [
    item("a.png", "image"),
    item("b.mp4", "video"),
    item("c.jpg", "image"),
    item("d.gif", "gif"),
    item("e.mp3", "audio"),
  ];

  it.each<[MediaTypeFilter, string[]]>([
    ["all", ["a.png", "b.mp4", "c.jpg", "d.gif", "e.mp3"]],
    ["image", ["a.png", "c.jpg"]],
    // GIFs group with video: both carry a frame sequence, which is the distinction
    // the filter is really offering.
    ["video", ["b.mp4", "d.gif"]],
    ["audio", ["e.mp3"]],
  ])("filters to %s", (filter, expectedNames) => {
    expect(applyMediaTypeFilter(items, filter).map((entry) => entry.name)).toEqual(expectedNames);
  });
});

describe("countMediaType", () => {
  const items = [
    item("a.png", "image"),
    item("b.mp4", "video"),
    item("c.jpg", "image"),
    item("d.gif", "gif"),
    item("e.mp3", "audio"),
  ];

  it("counts images and motion", () => {
    expect(countMediaType(items, "image")).toBe(2);
    expect(countMediaType(items, "video")).toBe(2);
    expect(countMediaType(items, "audio")).toBe(1);
  });

  it.each<MediaTypeFilter>(["all", "image", "video", "audio"])(
    "agrees with the grid it labels for %s",
    (filter) => {
      expect(countMediaType(items, filter)).toBe(applyMediaTypeFilter(items, filter).length);
    },
  );
});

describe("processGalleryItems", () => {
  const items = [
    item("a.png", "image"),
    { ...item("b.mp4", "video"), has_description: true },
    item("c.jpg", "image"),
  ];

  it("applies media type and caption filters before search and sort", () => {
    const result = processGalleryItems(items, {
      filter: "captioned",
      mediaTypeFilter: "video",
      fileFilter: "all",
      searchQuery: "",
      searchRegex: false,
      searchNames: true,
      sort: "name-asc",
    });

    expect(result.map((entry) => entry.name)).toEqual(["b.mp4"]);
  });

  // The point of the separate axis: duplicates narrows the caption filter's result rather
  // than replacing it.
  it("narrows the caption filter by duplicates instead of replacing it", () => {
    const mixed = [
      { ...item("kept.png", "image"), has_description: true, has_duplicate_file: true },
      { ...item("captioned.png", "image"), has_description: true },
      { ...item("dupe.png", "image"), has_duplicate_file: true },
    ];

    const result = processGalleryItems(mixed, {
      filter: "captioned",
      mediaTypeFilter: "all",
      fileFilter: "duplicates",
      searchQuery: "",
      searchRegex: false,
      searchNames: true,
      sort: "name-asc",
    });

    expect(result.map((entry) => entry.name)).toEqual(["kept.png"]);
  });
});

describe("applyFileFilter", () => {
  const items = [
    item("a.png", "image"),
    { ...item("b.png", "image"), has_duplicate_file: true },
    { ...item("c.png", "image"), has_duplicate_file: true },
    { ...item("d.png", "image"), has_candidate: true },
    { ...item("e.png", "image"), has_backup: true, has_watermarked_copy: true },
  ];

  it("passes everything through on all", () => {
    expect(applyFileFilter(items, "all")).toBe(items);
  });

  it("keeps only duplicates", () => {
    expect(applyFileFilter(items, "duplicates").map((entry) => entry.name)).toEqual([
      "b.png",
      "c.png",
    ]);
  });

  it("keeps only files an edit left a backup for", () => {
    expect(applyFileFilter(items, "edited").map((entry) => entry.name)).toEqual(["e.png"]);
  });

  it("keeps only files without an edit backup", () => {
    expect(applyFileFilter(items, "not-edited").map((entry) => entry.name)).toEqual([
      "a.png",
      "b.png",
      "c.png",
      "d.png",
    ]);
  });

  it("keeps only files with a candidate", () => {
    expect(applyFileFilter(items, "candidates").map((entry) => entry.name)).toEqual(["d.png"]);
  });

  it("keeps only files with a watermarked copy", () => {
    expect(applyFileFilter(items, "watermarked").map((entry) => entry.name)).toEqual(["e.png"]);
  });

  it("inverts every file filter to the files it leaves out", () => {
    for (const kind of FILE_FILTER_KINDS) {
      const kept = new Set(applyFileFilter(items, kind));
      const inverted = applyFileFilter(items, `not-${kind}`);

      expect(inverted).toEqual(items.filter((entry) => !kept.has(entry)));
    }
  });
});

describe("countFileFilters", () => {
  it("counts each inverse as what its filter leaves", () => {
    const counts = countFileFilters([
      { ...item("a.png", "image"), has_duplicate_file: true },
      { ...item("b.png", "image"), has_watermarked_copy: true, has_duplicate_file: true },
      item("c.png", "image"),
    ]);

    expect(counts.all).toBe(3);
    expect(counts.duplicates).toBe(2);
    expect(counts["not-duplicates"]).toBe(1);
    expect(counts.watermarked).toBe(1);
    expect(counts["not-watermarked"]).toBe(2);
  });
});

describe("processGalleryItems edited", () => {
  it("narrows the caption filter by edited files instead of replacing it", () => {
    const mixed = [
      { ...item("kept.png", "image"), has_description: true, has_backup: true },
      { ...item("captioned.png", "image"), has_description: true },
      { ...item("edited.png", "image"), has_backup: true },
    ];

    const result = processGalleryItems(mixed, {
      filter: "captioned",
      mediaTypeFilter: "all",
      fileFilter: "edited",
      searchQuery: "",
      searchRegex: false,
      searchNames: true,
      sort: "name-asc",
    });

    expect(result.map((entry) => entry.name)).toEqual(["kept.png"]);
  });
});

describe("processGalleryItems candidates", () => {
  it("narrows the caption filter by candidates instead of replacing it", () => {
    const mixed = [
      { ...item("kept.png", "image"), has_description: true, has_candidate: true },
      { ...item("captioned.png", "image"), has_description: true },
      { ...item("pending.png", "image"), has_candidate: true },
    ];

    const result = processGalleryItems(mixed, {
      filter: "captioned",
      mediaTypeFilter: "all",
      fileFilter: "candidates",
      searchQuery: "",
      searchRegex: false,
      searchNames: true,
      sort: "name-asc",
    });

    expect(result.map((entry) => entry.name)).toEqual(["kept.png"]);
  });
});

describe("sortGalleryItems", () => {
  const items = [
    item("bravo.png", "image", {
      created_at: "2026-01-02T00:00:00Z",
      modified_at: "2026-01-02T00:00:00Z",
      size: 200,
      width: 1280,
      height: 720,
      duration: 5,
      description: "y".repeat(50),
    }),
    item("alpha.png", "image", {
      created_at: "2026-01-01T00:00:00Z",
      modified_at: "2026-01-03T00:00:00Z",
      size: 100,
      width: 1920,
      height: 1080,
      duration: 10,
      description: "x".repeat(100),
    }),
    item("charlie.png", "image", {
      created_at: "2026-01-03T00:00:00Z",
      modified_at: "2026-01-01T00:00:00Z",
      size: 300,
      width: 640,
      height: 480,
      duration: 1,
      description: "z".repeat(10),
    }),
  ];

  it.each<[SortOption, string[]]>([
    ["name-asc", ["alpha.png", "bravo.png", "charlie.png"]],
    ["name-desc", ["charlie.png", "bravo.png", "alpha.png"]],
    ["date-asc", ["charlie.png", "bravo.png", "alpha.png"]],
    ["date-desc", ["alpha.png", "bravo.png", "charlie.png"]],
    ["created-asc", ["alpha.png", "bravo.png", "charlie.png"]],
    ["created-desc", ["charlie.png", "bravo.png", "alpha.png"]],
    ["size-asc", ["alpha.png", "bravo.png", "charlie.png"]],
    ["size-desc", ["charlie.png", "bravo.png", "alpha.png"]],
    ["caption-asc", ["charlie.png", "bravo.png", "alpha.png"]],
    ["caption-desc", ["alpha.png", "bravo.png", "charlie.png"]],
    ["megapixels-asc", ["charlie.png", "bravo.png", "alpha.png"]],
    ["megapixels-desc", ["alpha.png", "bravo.png", "charlie.png"]],
    ["duration-asc", ["charlie.png", "bravo.png", "alpha.png"]],
    ["duration-desc", ["alpha.png", "bravo.png", "charlie.png"]],
  ])("sorts by %s", (sort, expectedNames) => {
    expect(sortGalleryItems(items, sort).map((entry) => entry.name)).toEqual(expectedNames);
  });

  it("places items without dimensions first when sorting megapixels ascending", () => {
    const withMissing = [
      item("large.png", "image", { width: 2000, height: 2000 }),
      item("missing.png", "image"),
      item("small.png", "image", { width: 100, height: 100 }),
    ];

    expect(sortGalleryItems(withMissing, "megapixels-asc").map((entry) => entry.name)).toEqual([
      "missing.png",
      "small.png",
      "large.png",
    ]);
  });

  it("sorts by the modified time when the filesystem reports no creation time", () => {
    const mixed = [
      item("late.png", "image", { created_at: "2026-01-03T00:00:00Z" }),
      item("unknown.png", "image", { modified_at: "2026-01-02T00:00:00Z" }),
      item("early.png", "image", { created_at: "2026-01-01T00:00:00Z" }),
    ];

    expect(sortGalleryItems(mixed, "created-asc").map((entry) => entry.name)).toEqual([
      "early.png",
      "unknown.png",
      "late.png",
    ]);
  });

  it("places items without a duration first when sorting duration ascending", () => {
    const withMissing = [
      item("long.mp4", "video", { duration: 20 }),
      item("still.png", "image"),
      item("short.mp4", "video", { duration: 2 }),
    ];

    expect(sortGalleryItems(withMissing, "duration-asc").map((entry) => entry.name)).toEqual([
      "still.png",
      "short.mp4",
      "long.mp4",
    ]);
  });
});

describe("filterBySearch", () => {
  const items = [
    item("sunset.png", "image", { description: "Golden hour" }),
    item("beach.jpg", "image"),
    item("waves.mp4", "video", { description: "Ocean waves" }),
  ];

  it("matches file names case-insensitively", () => {
    expect(filterBySearch(items, "SUN", false, true).map((entry) => entry.name)).toEqual([
      "sunset.png",
    ]);
  });

  it("matches caption text", () => {
    expect(filterBySearch(items, "ocean", false, true).map((entry) => entry.name)).toEqual([
      "waves.mp4",
    ]);
  });

  it("returns all items for blank search", () => {
    expect(filterBySearch(items, "   ", false, true).map((entry) => entry.name)).toEqual([
      "sunset.png",
      "beach.jpg",
      "waves.mp4",
    ]);
  });

  it("matches with a valid regular expression", () => {
    expect(filterBySearch(items, "sun|ocean", true, true).map((entry) => entry.name)).toEqual([
      "sunset.png",
      "waves.mp4",
    ]);
  });

  it("matches nothing for an invalid regular expression, not the text taken literally", () => {
    const bracketed = [...items, item("[draft].png", "image")];

    expect(() => filterBySearch(bracketed, "[", true, true)).not.toThrow();
    expect(filterBySearch(bracketed, "[", true, true)).toEqual([]);
    expect(filterBySearch(bracketed, "[", false, true).map((entry) => entry.name)).toEqual([
      "[draft].png",
    ]);
  });

  it("ignores file names when name matching is off", () => {
    expect(filterBySearch(items, "sun", false, false).map((entry) => entry.name)).toEqual([]);
    expect(filterBySearch(items, "golden", false, false).map((entry) => entry.name)).toEqual([
      "sunset.png",
    ]);
  });

  describe("exclusion patterns", () => {
    const captioned = [
      item("portrait_001.png", "image", { description: "a woman standing in a field" }),
      item("portrait_002.png", "image", { description: "a man standing in a field" }),
    ];

    it("excludes captions containing the term when name matching is off", () => {
      expect(
        filterBySearch(captioned, "^((?!woman).)*$", true, false).map((entry) => entry.name),
      ).toEqual(["portrait_002.png"]);
    });

    it("matches everything when name matching is on, since names lack the term", () => {
      expect(
        filterBySearch(captioned, "^((?!woman).)*$", true, true).map((entry) => entry.name),
      ).toEqual(["portrait_001.png", "portrait_002.png"]);
    });

    it("spans multi-line captions", () => {
      const multiline = [
        item("a.png", "image", { description: "a woman standing\nin a field" }),
        item("b.png", "image", { description: "a man standing\nin a field" }),
      ];

      expect(
        filterBySearch(multiline, "^((?!woman).)*$", true, false).map((entry) => entry.name),
      ).toEqual(["b.png"]);
    });

    it("never matches an item without a caption", () => {
      const uncaptioned = [item("beach.jpg", "image")];

      expect(filterBySearch(uncaptioned, "^((?!woman).)*$", true, false)).toEqual([]);
    });
  });
});

describe("filterSubfoldersBySearch", () => {
  const folders = [folder("Vacation"), folder("Sunsets"), folder("Empty")];

  it("matches folder names case-insensitively", () => {
    expect(filterSubfoldersBySearch(folders, "VAC", false).map((entry) => entry.name)).toEqual([
      "Vacation",
    ]);
  });

  it("returns all folders for blank search", () => {
    expect(filterSubfoldersBySearch(folders, "  ", false)).toEqual(folders);
  });

  it("matches with a valid regular expression", () => {
    expect(
      filterSubfoldersBySearch(folders, "^(vac|sun)", true).map((entry) => entry.name),
    ).toEqual(["Vacation", "Sunsets"]);
  });

  it("matches nothing for an incomplete regular expression", () => {
    const named = [...folders, folder("vac(old)")];

    expect(() => filterSubfoldersBySearch(named, "vac(", true)).not.toThrow();
    expect(filterSubfoldersBySearch(named, "vac(", true)).toEqual([]);
  });
});

describe("searchRegexError", () => {
  it("names what is wrong with an invalid pattern", () => {
    expect(searchRegexError("[")).toMatch(/^[A-Z].*character class/);
    expect(searchRegexError("land(scape")).toMatch(/^[A-Z]/);
  });

  it("accepts a valid or blank pattern", () => {
    expect(searchRegexError("sun|ocean")).toBeNull();
    expect(searchRegexError("  ")).toBeNull();
  });
});

describe("applyItemFilter", () => {
  const items = [
    item("captioned.png", "image", { has_description: true }),
    item("missing.png", "image"),
  ];

  it("filters captioned and uncaptioned items", () => {
    expect(applyItemFilter(items, "captioned").map((entry) => entry.name)).toEqual([
      "captioned.png",
    ]);
    expect(applyItemFilter(items, "uncaptioned").map((entry) => entry.name)).toEqual([
      "missing.png",
    ]);
  });
});

describe("countCaptioned", () => {
  it("counts items with descriptions", () => {
    const items = [item("a.png", "image", { has_description: true }), item("b.png", "image")];

    expect(countCaptioned(items)).toBe(1);
  });
});

describe("sortOptionLabel", () => {
  it("names an order by its full label", () => {
    expect(sortOptionLabel("date-desc")).toBe("Date modified (newest)");
  });
});

describe("parseSortOption", () => {
  it("falls back to the default for invalid values", () => {
    expect(parseSortOption("not-a-sort")).toBe("date-desc");
    expect(parseSortOption("date-desc")).toBe("date-desc");
    expect(parseSortOption("megapixels-desc")).toBe("megapixels-desc");
    expect(parseSortOption("duration-desc")).toBe("duration-desc");
  });
});

describe("applyRanges", () => {
  const clip = (name: string, duration: number | null) => item(name, "video", { duration });

  it("keeps a value equal to min and drops one equal to max, as Statistics buckets do", () => {
    const items = [clip("a.mp4", 1.99), clip("b.mp4", 2), clip("c.mp4", 3.5), clip("d.mp4", 4)];

    const result = applyRanges(items, { duration: { min: 2, max: 4 } });

    expect(result.map((entry) => entry.name)).toEqual(["b.mp4", "c.mp4"]);
  });

  it("leaves a side open when its bound is missing", () => {
    const items = [clip("a.mp4", 1), clip("b.mp4", 20)];

    expect(applyRanges(items, { duration: { min: 10 } }).map((entry) => entry.name)).toEqual([
      "b.mp4",
    ]);
    expect(applyRanges(items, { duration: { max: 10 } }).map((entry) => entry.name)).toEqual([
      "a.mp4",
    ]);
  });

  it("drops files without the value: stills, GIFs and audio for duration", () => {
    const items = [
      clip("clip.mp4", 3),
      clip("unknown.mp4", null),
      item("still.png", "image"),
      item("loop.gif", "gif", { duration: 3 }),
      item("song.mp3", "audio", { duration: 3 }),
    ];

    expect(applyRanges(items, { duration: { min: 0 } }).map((entry) => entry.name)).toEqual([
      "clip.mp4",
    ]);
  });

  it("measures megapixels from known dimensions only", () => {
    const items = [
      item("big.png", "image", { width: 2000, height: 1000 }),
      item("small.png", "image", { width: 100, height: 100 }),
      item("unknown.png", "image"),
    ];

    expect(
      applyRanges(items, { megapixels: { min: 1, max: 4 } }).map((entry) => entry.name),
    ).toEqual(["big.png"]);
  });

  it("measures caption length in characters of a text caption", () => {
    const items = [
      item("long.png", "image", { caption_status: "text", description: "x".repeat(500) }),
      item("short.png", "image", { caption_status: "text", description: "x".repeat(50) }),
      item("none.png", "image"),
    ];

    expect(
      applyRanges(items, { caption_length: { min: 400, max: 600 } }).map((entry) => entry.name),
    ).toEqual(["long.png"]);
  });

  it("ANDs the axes and passes everything through without ranges", () => {
    const items = [
      item("a.mp4", "video", { duration: 3, width: 1920, height: 1080 }),
      item("b.mp4", "video", { duration: 3, width: 640, height: 360 }),
    ];

    expect(
      applyRanges(items, { duration: { min: 2, max: 4 }, megapixels: { min: 1 } }).map(
        (entry) => entry.name,
      ),
    ).toEqual(["a.mp4"]);
    expect(applyRanges(items, {})).toBe(items);
  });
});

describe("formatRange", () => {
  it("names both bounds, or the open side", () => {
    expect(formatRange("megapixels", { min: 1, max: 2 })).toBe("1 – 2 MP");
    expect(formatRange("duration", { min: 4 })).toBe("≥ 4 s");
    expect(formatRange("caption_length", { max: 256 })).toBe("< 256 characters");
    expect(formatRange("megapixels", { min: 0.3, max: 0.5 })).toBe("0.3 – 0.5 MP");
  });
});

describe("starred files", () => {
  const items = [
    item("charlie.png", "image", { starred_at: "2026-01-01T00:00:00Z" }),
    item("alpha.png", "image"),
    item("bravo.png", "image", { starred_at: "2026-01-03T00:00:00Z" }),
    item("delta.png", "image", { starred_at: null }),
  ];
  const names = (sorted: GalleryItem[]) => sorted.map((entry) => entry.name);

  it("filters to the starred files, or to the rest", () => {
    expect(names(applyFileFilter(items, "starred"))).toEqual(["charlie.png", "bravo.png"]);
    expect(names(applyFileFilter(items, "not-starred"))).toEqual(["alpha.png", "delta.png"]);
  });

  it("sorts the newest star first, then the unstarred files by name", () => {
    expect(names(sortGalleryItems(items, "starred-desc"))).toEqual([
      "bravo.png",
      "charlie.png",
      "alpha.png",
      "delta.png",
    ]);
  });

  it("keeps the unstarred files last when the oldest star comes first", () => {
    expect(names(sortGalleryItems(items, "starred-asc"))).toEqual([
      "charlie.png",
      "bravo.png",
      "alpha.png",
      "delta.png",
    ]);
  });

  it("reads a saved star sort back", () => {
    expect(parseSortOption("starred-desc")).toBe("starred-desc");
  });
});
