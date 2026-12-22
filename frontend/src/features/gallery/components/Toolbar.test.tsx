import { useState } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  acquireScrollLock,
  releaseScrollLock,
  resetScrollLockManagerForTests,
} from "@/shared/hooks/scrollLockManager";
import type {
  FileFilter,
  GalleryRanges,
  ItemFilter,
  MediaTypeFilter,
  SortOption,
} from "@/features/gallery/lib/query";
import type { CardBadgeMode, GalleryDisplayMode, GalleryItem } from "@/shared/types";
import { Toolbar } from "./Toolbar";

const defaultProps = {
  searchQuery: "",
  searchRegex: false,
  searchNames: true,
  sort: "name-asc" as SortOption,
  filter: "all" as ItemFilter,
  filterCounts: {
    all: 3,
    captioned: 2,
    issue: 0,
    uncaptioned: 1,
  },
  mediaTypeFilter: "all" as MediaTypeFilter,
  mediaTypeFilterCounts: {
    all: 3,
    image: 2,
    video: 1,
    audio: 0,
  },
  fileFilter: "all" as FileFilter,
  fileFilterCounts: {
    all: 5,
    edited: 3,
    "not-edited": 2,
    watermarked: 1,
    "not-watermarked": 4,
    duplicates: 2,
    "not-duplicates": 3,
    quality: 0,
    "not-quality": 5,
    candidates: 1,
    "not-candidates": 4,
    starred: 0,
    "not-starred": 5,
  },
  filteredCount: 3,
  displayMode: "large" as GalleryDisplayMode,
  onDisplayModeChange: vi.fn<(mode: GalleryDisplayMode) => void>(),
  badges: "full" as CardBadgeMode,
  onBadgesChange: vi.fn<(mode: CardBadgeMode) => void>(),
  pictureSize: 268,
  onPictureSizeChange: vi.fn<(value: number) => void>(),
  onSearchQueryChange: vi.fn<(value: string) => void>(),
  onSearchRegexChange: vi.fn<(value: boolean) => void>(),
  onSearchNamesChange: vi.fn<(value: boolean) => void>(),
  onSortChange: vi.fn<(value: SortOption) => void>(),
  onFilterChange: vi.fn<(value: ItemFilter) => void>(),
  onMediaTypeFilterChange: vi.fn<(value: MediaTypeFilter) => void>(),
  onFileFilterChange: vi.fn<(value: FileFilter) => void>(),
  onResetFilters: vi.fn<() => void>(),
  rangeControls: {
    ranges: {} as GalleryRanges,
    onRangesChange: vi.fn<(ranges: GalleryRanges) => void>(),
    rangeBaseItems: vi.fn<() => GalleryItem[]>(() => []),
  },
};

function renderToolbar(props: Partial<typeof defaultProps> = {}) {
  return render(<Toolbar {...defaultProps} {...props} />);
}

/** Owns the query as the gallery does, so typing and clearing reach the field. */
function SearchHarness() {
  const [searchQuery, setSearchQuery] = useState("");
  return (
    <Toolbar {...defaultProps} searchQuery={searchQuery} onSearchQueryChange={setSearchQuery} />
  );
}

describe("Toolbar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    resetScrollLockManagerForTests();
    document.documentElement.className = "";
  });

  it("focuses the search input with Ctrl+F", async () => {
    const user = userEvent.setup();
    renderToolbar();

    const search = screen.getByRole("searchbox", {
      name: "Search files and folders by name or caption",
    });
    expect(search).not.toHaveFocus();

    await user.keyboard("{Control>}f{/Control}");

    expect(search).toHaveFocus();
  });

  it("focuses the search input with a slash, which it does not type", async () => {
    const user = userEvent.setup();
    renderToolbar();

    await user.keyboard("/");

    const search = screen.getByRole("searchbox", {
      name: "Search files and folders by name or caption",
    });
    expect(search).toHaveFocus();
    expect(defaultProps.onSearchQueryChange).not.toHaveBeenCalled();
  });

  it("leaves a slash typed into another field alone", async () => {
    const user = userEvent.setup();
    renderToolbar();
    const other = document.body.appendChild(document.createElement("input"));

    try {
      await user.click(other);
      await user.keyboard("/");

      expect(other).toHaveFocus();
      expect(other).toHaveValue("/");
    } finally {
      other.remove();
    }
  });

  it("selects existing search text when focusing with the shortcut", async () => {
    const user = userEvent.setup();
    renderToolbar({ searchQuery: "sunset" });

    const search = screen.getByRole<HTMLInputElement>("searchbox", {
      name: "Search files and folders by name or caption",
    });

    await user.keyboard("{Control>}f{/Control}");

    expect(search).toHaveFocus();
    expect(search.selectionStart).toBe(0);
    expect(search.selectionEnd).toBe("sunset".length);
  });

  it("clears search with the clear button or Escape without collapsing the field", async () => {
    const user = userEvent.setup();
    render(<SearchHarness />);
    const search = screen.getByRole("searchbox", {
      name: "Search files and folders by name or caption",
    });

    await user.click(search);
    await user.type(search, "photo");
    expect(search).toHaveValue("photo");

    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(search).toHaveValue("");
    expect(search).toHaveFocus();

    await user.type(search, "lake");
    await user.keyboard("{Escape}");
    expect(search).toHaveValue("");
    await user.keyboard("{Escape}");
    expect(search).not.toHaveFocus();
  });

  it("toggles matching names in search", async () => {
    const user = userEvent.setup();
    renderToolbar({ searchQuery: "sun", searchNames: true });

    const namesToggle = screen.getByRole("button", { name: "Match file and folder names" });
    const regexToggle = screen.getByRole("button", { name: "Toggle regular expression search" });

    expect(namesToggle).toHaveAttribute("aria-pressed", "true");
    expect(
      namesToggle.compareDocumentPosition(regexToggle) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    await user.click(namesToggle);

    expect(defaultProps.onSearchNamesChange).toHaveBeenCalledWith(false);
  });

  it("toggles regular expression search without taking focus from the field", async () => {
    const user = userEvent.setup();
    renderToolbar({ searchQuery: "sun", searchRegex: false });
    const regexToggle = screen.getByRole("button", { name: "Toggle regular expression search" });

    expect(fireEvent.mouseDown(regexToggle)).toBe(false);
    await user.click(regexToggle);

    expect(defaultProps.onSearchRegexChange).toHaveBeenCalledWith(true);
  });

  it("flags an invalid regular expression on the field and says what is wrong", async () => {
    const { rerender } = renderToolbar({ searchQuery: "[", searchRegex: true });
    const search = screen.getByRole("searchbox", {
      name: "Search files and folders by name or caption",
    });

    expect(search).toHaveAttribute("aria-invalid", "true");
    expect(search).toHaveAccessibleDescription(/^Invalid regular expression: [A-Z]/);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(/Invalid regular expression/);

    rerender(<Toolbar {...defaultProps} searchQuery="[" searchRegex={false} />);
    expect(search).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("sorts from a compact menu button rather than a wide dropdown", () => {
    renderToolbar();

    expect(screen.getByRole("button", { name: "Sort media" })).toHaveAttribute(
      "aria-haspopup",
      "menu",
    );
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("labels the search box for captions only when names are excluded", () => {
    renderToolbar({ searchNames: false });

    expect(screen.getByRole("searchbox", { name: "Search captions" })).toBeInTheDocument();
  });

  it("opens the three-column filter panel with media type, caption, files, and range charts", async () => {
    const user = userEvent.setup();
    renderToolbar({ mediaTypeFilter: "video" });

    expect(screen.queryByRole("dialog", { name: "Filters" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Filter media" }));

    const panel = screen.getByRole("dialog", { name: "Filters" });
    expect(within(panel).getByRole("group", { name: "Media type" })).toBeInTheDocument();
    expect(within(panel).getByRole("group", { name: "Caption status" })).toBeInTheDocument();
    expect(within(panel).getByRole("group", { name: "Files" })).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Videos and GIFs (1)" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await user.click(within(panel).getByRole("button", { name: "Images (2)" }));
    expect(defaultProps.onMediaTypeFilterChange).toHaveBeenCalledWith("image");
    // Picking one axis leaves the panel open for the next.
    expect(screen.getByRole("dialog", { name: "Filters" })).toBeInTheDocument();
  });

  it("shows active ranges in the filter panel and clears a range with its X button", async () => {
    const user = userEvent.setup();
    const onRangesChange = vi.fn<(ranges: GalleryRanges) => void>();
    renderToolbar({
      rangeControls: {
        ...defaultProps.rangeControls,
        ranges: { megapixels: { min: 1, max: 2 } },
        onRangesChange,
      },
    });

    await user.click(screen.getByRole("button", { name: "Filter media" }));
    const panel = screen.getByRole("dialog", { name: "Filters" });
    expect(within(panel).getByText("1 – 2 MP")).toBeInTheDocument();

    await user.click(within(panel).getByRole("button", { name: "Clear megapixels range" }));
    expect(onRangesChange).toHaveBeenCalledWith({});
  });

  it("names active ranges in the filter button's tooltip summary", async () => {
    const user = userEvent.setup();
    renderToolbar({
      rangeControls: { ...defaultProps.rangeControls, ranges: { duration: { min: 4 } } },
    });

    await user.hover(screen.getByRole("button", { name: "Filter media" }));

    expect(await screen.findByText("Filtering by ≥ 4 s")).toBeInTheDocument();
  });

  it("picks an inverted file filter through Invert and relabels every row", async () => {
    const user = userEvent.setup();
    renderToolbar();

    await user.click(screen.getByRole("button", { name: "Filter media" }));
    const panel = screen.getByRole("dialog", { name: "Filters" });
    const invert = within(panel).getByRole("checkbox", { name: "Invert" });
    expect(invert).not.toBeChecked();

    await user.click(invert);
    expect(invert).toBeChecked();
    expect(defaultProps.onFileFilterChange).not.toHaveBeenCalled();

    const filesGroup = within(panel).getByRole("group", { name: "Files" });
    expect(
      within(filesGroup)
        .getAllByRole("button")
        .map((item) => item.getAttribute("aria-label")),
    ).toEqual([
      "Files not starred (5)",
      "Unedited files (2)",
      "Files not watermarked (4)",
      "Files not duplicated (3)",
      "Files without quality findings (5)",
      "Files without a ComfyUI candidate (4)",
    ]);

    await user.click(within(filesGroup).getByRole("button", { name: "Unedited files (2)" }));
    expect(defaultProps.onFileFilterChange).toHaveBeenCalledWith("not-edited");
  });

  it("flips an active file filter when Invert is toggled", async () => {
    const user = userEvent.setup();
    renderToolbar({ fileFilter: "watermarked" });

    await user.click(screen.getByRole("button", { name: "Filter media" }));
    await user.click(screen.getByRole("checkbox", { name: "Invert" }));

    expect(defaultProps.onFileFilterChange).toHaveBeenCalledWith("not-watermarked");
  });

  it("clears an active file filter by clicking its pressed row again", async () => {
    const user = userEvent.setup();
    renderToolbar({ fileFilter: "duplicates" });

    await user.click(screen.getByRole("button", { name: "Filter media" }));
    const row = screen.getByRole("button", { name: "Duplicates (2)" });
    expect(row).toHaveAttribute("aria-pressed", "true");

    await user.click(row);
    expect(defaultProps.onFileFilterChange).toHaveBeenCalledWith("all");
  });

  it("shows active filter count and inline removable chips", async () => {
    const user = userEvent.setup();
    renderToolbar({ fileFilter: "candidates", filter: "uncaptioned" });

    const trigger = screen.getByRole("button", { name: "Filter media" });
    expect(trigger).toHaveClass("toolbar__filter-menu-trigger--filtering");
    expect(trigger).toHaveTextContent("Filter · 2");

    await user.click(screen.getByRole("button", { name: "Remove file filter: Candidates" }));
    expect(defaultProps.onFileFilterChange).toHaveBeenCalledWith("all");
  });

  it("resets all filters from the filter panel footer", async () => {
    const user = userEvent.setup();
    renderToolbar({ filter: "captioned" });

    await user.click(screen.getByRole("button", { name: "Filter media" }));
    await user.click(screen.getByRole("button", { name: "Reset all" }));

    expect(defaultProps.onResetFilters).toHaveBeenCalledOnce();
  });

  it("closes the filter panel on Escape", async () => {
    const user = userEvent.setup();
    renderToolbar();

    await user.click(screen.getByRole("button", { name: "Filter media" }));
    expect(screen.getByRole("dialog", { name: "Filters" })).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Filters" })).not.toBeInTheDocument();
  });

  it("counts filter options against the active search", async () => {
    const user = userEvent.setup();
    renderToolbar({ searchQuery: "sun" });

    await user.click(screen.getByRole("button", { name: "Filter media" }));

    expect(
      screen.getByRole("button", { name: 'Captioned (2 matching "sun")' }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Duplicates \(2 matching/ })).toBeInTheDocument();
  });

  it("switches gallery view from the segmented buttons and adjusts picture size", async () => {
    const user = userEvent.setup();
    renderToolbar();

    await user.click(screen.getByRole("radio", { name: "Pictures only" }));
    expect(defaultProps.onDisplayModeChange).toHaveBeenCalledWith("small");

    const slider = screen.getByRole("slider", { name: "Picture size" });
    fireEvent.change(slider, { target: { value: "320" } });
    expect(defaultProps.onPictureSizeChange).toHaveBeenCalledWith(320);

    fireEvent.doubleClick(slider);
    expect(defaultProps.onPictureSizeChange).toHaveBeenCalledWith(268);
  });

  it("does not focus search while an overlay is open", async () => {
    const user = userEvent.setup();
    const lock = acquireScrollLock("dialog-open");
    try {
      renderToolbar();

      const search = screen.getByRole("searchbox", {
        name: "Search files and folders by name or caption",
      });

      await user.keyboard("{Control>}f{/Control}");

      expect(search).not.toHaveFocus();
    } finally {
      releaseScrollLock(lock);
    }
  });
});
