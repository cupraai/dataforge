import { useState } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  acquireScrollLock,
  releaseScrollLock,
  resetScrollLockManagerForTests,
} from "@/shared/hooks/scrollLockManager";
import type {
  FileFilter,
  ItemFilter,
  MediaTypeFilter,
  SortOption,
} from "@/features/gallery/lib/query";
import type { GalleryRanges } from "@/features/gallery/lib/query";
import type { GalleryItem, FolderInstructionsResponse } from "@/shared/types";
import { instructionFile } from "@/test/instructionFixtures";
import { Toolbar } from "./Toolbar";

vi.mock("@/features/jobs/components/JobsButton", () => ({
  JobsButton: () => null,
}));

vi.mock("@/shared/notifications/NotificationsButton", () => ({
  NotificationsButton: () => null,
}));

vi.mock("@/features/automation/components/SystemSpecsButton", () => ({
  SystemSpecsButton: () => null,
}));

const defaultProps = {
  subfolderCount: 1,
  fileCount: 3,
  captionedCount: 2,
  issueCount: 0,
  instructions: undefined as FolderInstructionsResponse | undefined,
  hasCaptionBackup: false,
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
  statsOpen: false,
  onToggleStats: vi.fn<() => void>(),
  onOpenSettings: vi.fn<() => void>(),
  onSearchQueryChange: vi.fn<(value: string) => void>(),
  onSearchRegexChange: vi.fn<(value: boolean) => void>(),
  onSearchNamesChange: vi.fn<(value: boolean) => void>(),
  onSortChange: vi.fn<(value: SortOption) => void>(),
  onFilterChange: vi.fn<(value: ItemFilter) => void>(),
  onMediaTypeFilterChange: vi.fn<(value: MediaTypeFilter) => void>(),
  onFileFilterChange: vi.fn<(value: FileFilter) => void>(),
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

  it("expands search while focused or holding a query, and collapses once cleared and blurred", async () => {
    const user = userEvent.setup();
    render(<SearchHarness />);
    const search = screen.getByRole("searchbox", {
      name: "Search files and folders by name or caption",
    });
    const field = search.closest(".toolbar__search");
    expect(field).toHaveClass("toolbar__search--collapsed");

    await user.click(search);
    expect(field).toHaveClass("toolbar__search--expanded");

    await user.type(search, "photo");
    await user.click(document.body);
    expect(search).not.toHaveFocus();
    expect(field).toHaveClass("toolbar__search--expanded");

    await user.keyboard("{Control>}f{/Control}");
    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(search).toHaveValue("");
    expect(search).toHaveFocus();
    expect(field).toHaveClass("toolbar__search--expanded");

    await user.click(document.body);
    expect(field).toHaveClass("toolbar__search--collapsed");
  });

  it("explains the search toggles in a tooltip, and drops it while the field is focused", async () => {
    const user = userEvent.setup();
    renderToolbar();
    const search = screen.getByRole("searchbox", {
      name: "Search files and folders by name or caption",
    });

    await user.hover(search);
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip).toHaveTextContent("Include file and folder names");
    expect(tooltip).toHaveTextContent("Use regular expressions");

    await user.keyboard("{Control>}f{/Control}");
    expect(search).toHaveFocus();
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  });

  it("tracks the query length so the expanded field can grow with it", () => {
    const { rerender } = renderToolbar({ searchQuery: "sun" });

    const field = () => document.querySelector(".toolbar__search") as HTMLElement;
    expect(field().style.getPropertyValue("--toolbar-search-length")).toBe("3");

    rerender(<Toolbar {...defaultProps} searchQuery={"a".repeat(40)} />);
    expect(field().style.getPropertyValue("--toolbar-search-length")).toBe("40");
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

  it("opens every filter group from the filter menu", async () => {
    const user = userEvent.setup();
    renderToolbar({ mediaTypeFilter: "video" });

    expect(screen.queryByRole("menu", { name: "Filters" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Filter media" }));

    const menu = screen.getByRole("menu", { name: "Filters" });
    expect(within(menu).getByRole("group", { name: "Media type" })).toBeInTheDocument();
    expect(within(menu).getByRole("group", { name: "Caption status" })).toBeInTheDocument();
    // Duplicates is a property of the file, so it gets its own axis rather than sitting
    // among the caption states.
    expect(within(menu).getByRole("group", { name: "Files" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitemradio", { name: "Videos and GIFs (1)" })).toBeChecked();

    await user.click(within(menu).getByRole("menuitemradio", { name: "Images (2)" }));
    expect(defaultProps.onMediaTypeFilterChange).toHaveBeenCalledWith("image");
    // Picking one axis leaves the menu open for the other.
    expect(screen.getByRole("menu", { name: "Filters" })).toBeInTheDocument();
  });

  it("shows each range and opens the range dialog on the picked axis", async () => {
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
    const ranges = within(screen.getByRole("menu", { name: "Filters" })).getByRole("group", {
      name: "Ranges",
    });
    expect(
      within(ranges).getByRole("menuitem", { name: /Megapixels\s*1 – 2 MP/ }),
    ).toBeInTheDocument();
    expect(
      within(ranges).getByRole("menuitem", { name: /Video duration\s*Any/ }),
    ).toBeInTheDocument();

    await user.click(within(ranges).getByRole("menuitem", { name: /Video duration/ }));
    const dialog = screen.getByRole("dialog", { name: "Filter by range" });
    expect(within(dialog).getByRole("textbox", { name: "Minimum video duration" })).toHaveFocus();

    await user.type(within(dialog).getByRole("textbox", { name: "Minimum video duration" }), "2");
    await user.type(within(dialog).getByRole("textbox", { name: "Maximum video duration" }), "8");
    await user.click(within(dialog).getByRole("button", { name: "Apply" }));

    expect(onRangesChange).toHaveBeenCalledWith({
      megapixels: { min: 1, max: 2 },
      duration: { min: 2, max: 8 },
    });
    expect(screen.queryByRole("dialog", { name: "Filter by range" })).not.toBeInTheDocument();
  });

  it("names active ranges in the filter button's tooltip summary", async () => {
    const user = userEvent.setup();
    renderToolbar({
      rangeControls: { ...defaultProps.rangeControls, ranges: { duration: { min: 4 } } },
    });

    await user.hover(screen.getByRole("button", { name: "Filter media" }));

    expect(await screen.findByText("Filtering by ≥ 4 s")).toBeInTheDocument();
  });

  it("keeps the file options out of the caption status group", async () => {
    const user = userEvent.setup();
    renderToolbar();

    await user.click(screen.getByRole("button", { name: "Filter media" }));

    const menu = screen.getByRole("menu", { name: "Filters" });
    const captionGroup = within(menu).getByRole("group", { name: "Caption status" });
    const filesGroup = within(menu).getByRole("group", { name: "Files" });

    expect(within(captionGroup).queryByRole("menuitemradio", { name: /Duplicates/ })).toBeNull();
    expect(
      within(filesGroup).getByRole("menuitemradio", { name: "Duplicates (2)" }),
    ).toBeInTheDocument();
    expect(
      within(filesGroup).getByRole("menuitemradio", { name: "ComfyUI candidates (1)" }),
    ).toBeInTheDocument();
  });

  // Same shape as the other two axes, so "All" is what switches the section back off.
  it("offers All first in the Files group, checked by default", async () => {
    const user = userEvent.setup();
    renderToolbar();

    await user.click(screen.getByRole("button", { name: "Filter media" }));

    const filesGroup = within(screen.getByRole("menu", { name: "Filters" })).getByRole("group", {
      name: "Files",
    });
    const all = within(filesGroup).getByRole("menuitemradio", { name: "All files (5)" });
    const edited = within(filesGroup).getByRole("menuitemradio", { name: "Edited files (3)" });
    const watermarked = within(filesGroup).getByRole("menuitemradio", {
      name: "Watermarked files (1)",
    });
    const duplicates = within(filesGroup).getByRole("menuitemradio", { name: "Duplicates (2)" });
    const candidates = within(filesGroup).getByRole("menuitemradio", {
      name: "ComfyUI candidates (1)",
    });

    expect(all).toBeChecked();
    expect(duplicates).not.toBeChecked();
    const inOrder = [all, edited, watermarked, duplicates, candidates];
    for (const [index, option] of inOrder.slice(0, -1).entries()) {
      const next = inOrder[index + 1];
      expect(option.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it("picks the edited filter", async () => {
    const user = userEvent.setup();
    renderToolbar();

    await user.click(screen.getByRole("button", { name: "Filter media" }));
    await user.click(screen.getByRole("menuitemradio", { name: "Edited files (3)" }));

    expect(defaultProps.onFileFilterChange).toHaveBeenCalledWith("edited");
  });

  // Sized in but never shown, so turning on Invert leaves the menu's width alone.
  it("holds room in the Edited files row for the Unedited label and its count", async () => {
    const user = userEvent.setup();
    renderToolbar();

    await user.click(screen.getByRole("button", { name: "Filter media" }));
    const edited = screen.getByRole("menuitemradio", { name: "Edited files (3)" });
    const reserved = Array.from(edited.querySelectorAll(".menu__reserve"));

    expect(reserved.map((element) => element.textContent)).toEqual(["Unedited", "2"]);
    for (const element of reserved) expect(element).toHaveAttribute("aria-hidden", "true");
  });

  it("picks an inverted filter through Invert", async () => {
    const user = userEvent.setup();
    renderToolbar();

    await user.click(screen.getByRole("button", { name: "Filter media" }));
    await user.click(screen.getByRole("menuitemcheckbox", { name: "Invert file filters" }));
    await user.click(screen.getByRole("menuitemradio", { name: "Unedited files (2)" }));

    expect(defaultProps.onFileFilterChange).toHaveBeenCalledWith("not-edited");
  });

  // One toggle in the heading, so the rows and their counts keep the other groups' columns.
  it("relabels every file filter as its inverse while Invert is on", async () => {
    const user = userEvent.setup();
    renderToolbar();

    await user.click(screen.getByRole("button", { name: "Filter media" }));
    const filesGroup = within(screen.getByRole("menu", { name: "Filters" })).getByRole("group", {
      name: "Files",
    });
    const invert = within(filesGroup).getByRole("menuitemcheckbox", {
      name: "Invert file filters",
    });
    expect(invert).not.toBeChecked();
    await user.click(invert);

    expect(invert).toBeChecked();
    expect(defaultProps.onFileFilterChange).not.toHaveBeenCalled();
    expect(
      within(filesGroup)
        .getAllByRole("menuitemradio")
        .map((item) => item.getAttribute("aria-label")),
    ).toEqual([
      "All files (5)",
      "Files not starred (5)",
      "Unedited files (2)",
      "Files not watermarked (4)",
      "Files not duplicated (3)",
      "Files without quality findings (5)",
      "Files without a ComfyUI candidate (4)",
    ]);
  });

  it("flips an active file filter in one click", async () => {
    const user = userEvent.setup();
    renderToolbar({ fileFilter: "watermarked" });

    await user.click(screen.getByRole("button", { name: "Filter media" }));
    await user.click(screen.getByRole("menuitemcheckbox", { name: "Invert file filters" }));

    expect(defaultProps.onFileFilterChange).toHaveBeenCalledWith("not-watermarked");
  });

  it("shows an active inverted filter inverted and checked", async () => {
    const user = userEvent.setup();
    renderToolbar({ fileFilter: "not-duplicates" });

    await user.click(screen.getByRole("button", { name: "Filter media" }));

    expect(screen.getByRole("menuitemcheckbox", { name: "Invert file filters" })).toBeChecked();
    expect(screen.getByRole("menuitemradio", { name: "Files not duplicated (3)" })).toBeChecked();
    expect(screen.queryByRole("menuitemradio", { name: "Duplicates (2)" })).toBeNull();
  });

  it("names an inverted filter in the trigger's summary", async () => {
    const user = userEvent.setup();
    renderToolbar({ fileFilter: "not-edited" });

    await user.hover(screen.getByRole("button", { name: "Filter media" }));

    expect(await screen.findByText("Filtering by Unedited")).toBeInTheDocument();
  });

  it("picks a file filter and reports the value", async () => {
    const user = userEvent.setup();
    renderToolbar();

    await user.click(screen.getByRole("button", { name: "Filter media" }));
    await user.click(screen.getByRole("menuitemradio", { name: "Duplicates (2)" }));

    expect(defaultProps.onFileFilterChange).toHaveBeenCalledWith("duplicates");
    // Same as the other axes: selecting does not close the menu.
    expect(screen.getByRole("menu", { name: "Filters" })).toBeInTheDocument();
  });

  // Two checkboxes could each switch off; a lone radio could not.
  it("clears the file filter through All", async () => {
    const user = userEvent.setup();
    renderToolbar({ fileFilter: "duplicates" });

    await user.click(screen.getByRole("button", { name: "Filter media" }));

    expect(screen.getByRole("menuitemradio", { name: "Duplicates (2)" })).toBeChecked();

    await user.click(screen.getByRole("menuitemradio", { name: "All files (5)" }));

    expect(defaultProps.onFileFilterChange).toHaveBeenCalledWith("all");
  });

  it("counts the file options against the active search", async () => {
    const user = userEvent.setup();
    renderToolbar({ searchQuery: "sun" });

    await user.click(screen.getByRole("button", { name: "Filter media" }));

    expect(
      screen.getByRole("menuitemradio", { name: /Duplicates \(2 matching/ }),
    ).toBeInTheDocument();
  });

  it("marks the trigger as filtering when a file filter is the only active axis", () => {
    renderToolbar({ fileFilter: "candidates" });

    const trigger = screen.getByRole("button", { name: "Filter media" });
    expect(trigger).toHaveClass("toolbar__filter-menu-trigger--filtering");
    expect(trigger.querySelector(".toolbar__filter-menu-trigger-dot")).toBeNull();
  });

  it("closes the filter menu on Escape", async () => {
    const user = userEvent.setup();
    renderToolbar();

    await user.click(screen.getByRole("button", { name: "Filter media" }));
    expect(screen.getByRole("menu", { name: "Filters" })).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu", { name: "Filters" })).not.toBeInTheDocument();
  });

  it("counts filter options against the active search", async () => {
    const user = userEvent.setup();
    renderToolbar({ searchQuery: "sun" });

    await user.click(screen.getByRole("button", { name: "Filter media" }));

    expect(
      screen.getByRole("menuitemradio", { name: 'Captioned (2 matching "sun")' }),
    ).toBeInTheDocument();
  });

  it("shows caption issues as a warning count next to the other stats", () => {
    renderToolbar({ issueCount: 2 });

    const stat = screen.getByLabelText("2 caption issues");
    expect(stat).toHaveClass("stat--warning");
    expect(stat).toHaveTextContent("2");
    expect(stat.closest(".toolbar__stats")).not.toBeNull();
  });

  it("filters to caption issues when the issue count is clicked", async () => {
    const user = userEvent.setup();
    renderToolbar({ issueCount: 2 });

    await user.click(screen.getByLabelText("2 caption issues"));

    expect(defaultProps.onFilterChange).toHaveBeenCalledWith("issue");
  });

  it("clears the filter when the active issue count is clicked again", async () => {
    const user = userEvent.setup();
    renderToolbar({ issueCount: 2, filter: "issue" });

    const stat = screen.getByLabelText("2 caption issues");

    await user.click(stat);

    expect(defaultProps.onFilterChange).toHaveBeenCalledWith("all");
  });

  it("filters to captioned files when the captioned count is clicked", async () => {
    const user = userEvent.setup();
    renderToolbar();

    const stat = screen.getByLabelText("2 captioned (67%)");
    expect(stat).toHaveClass("stat--filter");

    await user.click(stat);

    expect(defaultProps.onFilterChange).toHaveBeenCalledWith("captioned");
  });

  it("clears the filter when the active captioned count is clicked again", async () => {
    const user = userEvent.setup();
    renderToolbar({ filter: "captioned" });

    const stat = screen.getByLabelText("2 captioned (67%)");

    await user.click(stat);

    expect(defaultProps.onFilterChange).toHaveBeenCalledWith("all");
  });

  it("toggles the count filters from the keyboard and says which one is on", async () => {
    const user = userEvent.setup();
    renderToolbar({ issueCount: 2, filter: "issue" });

    const captioned = screen.getByRole("button", { name: "2 captioned (67%)" });
    const issues = screen.getByRole("button", { name: "2 caption issues" });
    expect(captioned).toHaveAttribute("aria-pressed", "false");
    expect(issues).toHaveAttribute("aria-pressed", "true");

    captioned.focus();
    await user.keyboard("{Enter}");

    expect(defaultProps.onFilterChange).toHaveBeenCalledWith("captioned");
  });

  it("names a single caption issue in the singular", () => {
    renderToolbar({ issueCount: 1 });

    expect(screen.getByLabelText("1 caption issue")).toBeInTheDocument();
  });

  it("hides the issue count when the folder has none", () => {
    renderToolbar();

    expect(screen.queryByLabelText(/caption issue/)).not.toBeInTheDocument();
  });

  it("marks the stats when the open folder has backed up captions", () => {
    renderToolbar({ hasCaptionBackup: true });

    const marker = screen.getByLabelText("This folder has backed up captions");
    expect(marker.closest(".toolbar__markers")).not.toBeNull();
    expect(marker.closest(".toolbar__stats")).not.toBeNull();
  });

  it("marks the stats when the open folder has its own system prompt", () => {
    renderToolbar({
      instructions: {
        sysprompt: instructionFile({ has_file: true, text: "Describe." }),
        caption_rules: instructionFile(),
        caption_rules_template: "",
      },
    });

    const marker = screen.getByLabelText("System prompt: Local: .sysprompt");
    expect(marker.closest(".toolbar__markers")).not.toBeNull();
    expect(screen.queryByLabelText(/caption rules/)).not.toBeInTheDocument();
  });

  it("marks the stats when the open folder has its own caption rules", () => {
    renderToolbar({
      instructions: {
        sysprompt: instructionFile(),
        caption_rules: instructionFile(
          { has_file: true, text: "trigger: example" },
          ".captionrules",
        ),
        caption_rules_template: "",
      },
    });

    const marker = screen.getByLabelText("Caption rules: Local: .captionrules");
    expect(marker.closest(".toolbar__markers")).not.toBeNull();
    expect(screen.queryByLabelText(/system prompt/)).not.toBeInTheDocument();
  });

  it("groups every folder marker behind one divider, instructions first", () => {
    renderToolbar({
      instructions: {
        sysprompt: instructionFile({ has_file: true, text: "Describe." }),
        caption_rules: instructionFile(
          { has_file: true, text: "trigger: example" },
          ".captionrules",
        ),
        caption_rules_template: "",
      },
      hasCaptionBackup: true,
    });

    const groups = document.querySelectorAll(".toolbar__markers");
    expect(groups).toHaveLength(1);
    expect(
      Array.from(groups[0].querySelectorAll(".stat"), (marker) =>
        marker.getAttribute("aria-label"),
      ),
    ).toEqual([
      "System prompt: Local: .sysprompt",
      "Caption rules: Local: .captionrules",
      "This folder has backed up captions",
    ]);
  });

  it("opens each marker's own dialog on click", async () => {
    const user = userEvent.setup();
    const onOpenInstructions = vi.fn<(tab: "sysprompt" | "caption_rules") => void>();
    const onRestoreCaptions = vi.fn<() => void>();
    render(
      <Toolbar
        {...defaultProps}
        instructions={{
          sysprompt: instructionFile({ has_file: true, text: "Describe." }),
          caption_rules: instructionFile(
            { has_file: true, text: "trigger: example" },
            ".captionrules",
          ),
          caption_rules_template: "",
        }}
        hasCaptionBackup
        onOpenInstructions={onOpenInstructions}
        onRestoreCaptions={onRestoreCaptions}
      />,
    );

    await user.click(screen.getByRole("button", { name: "System prompt: Local: .sysprompt" }));
    await user.click(screen.getByRole("button", { name: "Caption rules: Local: .captionrules" }));
    await user.click(screen.getByRole("button", { name: "This folder has backed up captions" }));

    expect(onOpenInstructions.mock.calls).toEqual([["sysprompt"], ["caption_rules"]]);
    expect(onRestoreCaptions).toHaveBeenCalledOnce();
  });

  it("marks inherited sources and highlights invalid instructions", () => {
    const prompt = instructionFile({
      parent_folder: "C:\\datasets",
      parent_relative_path: "..\\.sysprompt",
      parent_text: "# Instructions",
    });
    const rules = instructionFile({ has_file: true, text: "unknown: value" }, ".captionrules");
    rules.state = { ...rules.state, status: "invalid", message: "unknown setting" };
    renderToolbar({
      instructions: { sysprompt: prompt, caption_rules: rules, caption_rules_template: "" },
    });
    expect(screen.getByLabelText("System prompt: Inherited: ..\\.sysprompt")).toBeInTheDocument();
    expect(screen.getByLabelText("Caption rules: Local, Invalid: .captionrules")).toHaveClass(
      "stat--warning",
    );
  });

  it("leaves the stats unmarked without instructions or a backup", () => {
    renderToolbar();

    expect(document.querySelector(".toolbar__markers")).toBeNull();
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
