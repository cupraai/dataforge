import { describe, expect, it, vi } from "vite-plus/test";
import { folderLeafName } from "@/features/folder/lib/folderPath";
import {
  iconFilter,
  iconFilterX,
  iconPencilLine,
  iconSquareExclamationPoint,
  iconTrash2,
} from "@/shared/icons";
import type { ExternalJob, Job, SidecarKind, Workflow } from "@/shared/types";
import { externalJob as makeExternalJob } from "@/test/fixtures";
import type { QuickActionItem, QuickActionSection } from "../types";
import {
  buildSettleAllCandidatesItems,
  buildAppCommandItems,
  buildCommandItems,
  buildFilterItems,
  buildFolderCommandItems,
  buildFolderPathCommandItems,
  buildNavigationCommandItems,
  buildReviewCommandItems,
  buildSyspromptCommandItem,
  buildManageWorkflowsCommandItem,
  buildJobItems,
  buildSelectionCommandItems,
  buildSidecarSweepItems,
  buildSettingsPageItems,
  buildSubfolderItems,
  buildViewCommandItems,
  quickActionJobFolderId,
  type ViewCommandOptions,
  type SettleAllCandidatesOptions,
  type CommandOptions,
  type FilterCommandOptions,
  type SelectionCommandOptions,
  type SidecarSweepOptions,
} from "./buildQuickActionItems";
import { flattenGroups, orderQuickActionItems, rankQuickActionItems } from "./quickActionResults";
import {
  SORT_OPTIONS,
  type FileFilter,
  type ItemFilter,
  type MediaTypeFilter,
  type SortOption,
} from "@/features/gallery/lib/query";
import {
  SETTINGS_SECTIONS,
  type SettingsPageTarget,
} from "@/features/settings/lib/settingsSections";
import type { GalleryDisplayMode, ThemePreference } from "@/shared/types";

function sections(overrides: Partial<Record<QuickActionSection, QuickActionItem[]>> = {}) {
  return {
    run: [],
    commands: [],
    filters: [],
    subfolders: [],
    recentFolders: [],
    favorites: [],
    jobs: [],
    ...overrides,
  };
}

function idsFor(items: QuickActionItem[], query: string) {
  return flattenGroups(rankQuickActionItems(items, query)).map((item) => item.id);
}

function navigationItems(
  overrides: Partial<Parameters<typeof buildNavigationCommandItems>[0]> = {},
) {
  return buildNavigationCommandItems({
    parentPath: "C:\\Photos",
    atHome: false,
    onGoHome: vi.fn<() => void>(),
    onNavigate: vi.fn<(path: string) => void>(),
    ...overrides,
  });
}

describe("buildNavigationCommandItems", () => {
  it("lists home and parent under stable ids", () => {
    expect(navigationItems().map((item) => item.id)).toEqual([
      "cmd:home-folder",
      "cmd:parent-folder",
    ]);
  });

  it("disables home at home and parent at a root", () => {
    const [home, parent] = navigationItems({ atHome: true, parentPath: null });

    expect(home.disabled).toBe(true);
    expect(parent.disabled).toBe(true);
    expect(parent.detail).toBe("No parent folder");
  });

  it("navigates to the parent it names", () => {
    const onNavigate = vi.fn<(path: string) => void>();
    const [, parent] = navigationItems({ onNavigate });

    parent.run();

    expect(parent.detail).toBe("C:\\Photos");
    expect(onNavigate).toHaveBeenCalledWith("C:\\Photos");
  });
});

describe("buildFolderCommandItems", () => {
  it("offers only refresh for a folder that has gone missing", () => {
    const items = buildFolderCommandItems({
      folderFound: false,
      isFavorite: false,
      onCreateFolder: vi.fn<() => void>(),
      onToggleFavorite: vi.fn<() => void>(),
      onRefresh: vi.fn<() => void>(),
    });

    expect(items.map((item) => item.id)).toEqual(["cmd:refresh-folder"]);
  });

  it.each([
    [false, "cmd:favorite-folder", "Favorite folder"],
    [true, "cmd:unfavorite-folder", "Unfavorite folder"],
  ])("offers the favorite toggle that applies when favorite is %s", (isFavorite, id, label) => {
    const onToggleFavorite = vi.fn<() => void>();
    const toggle = buildFolderCommandItems({
      folderFound: true,
      isFavorite,
      onCreateFolder: vi.fn<() => void>(),
      onToggleFavorite,
      onRefresh: vi.fn<() => void>(),
    }).find((item) => item.id === id);

    toggle?.run();

    expect(toggle?.label).toBe(label);
    expect(onToggleFavorite).toHaveBeenCalledOnce();
  });

  it("offers deleting the folder only while a delete handler is set", () => {
    const options = {
      folderFound: true,
      isFavorite: false,
      onCreateFolder: vi.fn<() => void>(),
      onToggleFavorite: vi.fn<() => void>(),
      onRefresh: vi.fn<() => void>(),
    };
    const onDeleteFolder = vi.fn<() => void>();

    expect(buildFolderCommandItems(options).map((item) => item.id)).not.toContain(
      "cmd:delete-folder",
    );

    const items = buildFolderCommandItems({ ...options, onDeleteFolder });
    expect(idsFor(items, "rmdir")).toEqual(["cmd:delete-folder"]);
    const row = items.find((item) => item.id === "cmd:delete-folder");
    expect(row?.icon).toBe(iconTrash2);
    row?.run();
    expect(onDeleteFolder).toHaveBeenCalledOnce();
  });

  it("offers renaming the folder only while a rename handler is set", () => {
    const options = {
      folderFound: true,
      isFavorite: false,
      onCreateFolder: vi.fn<() => void>(),
      onToggleFavorite: vi.fn<() => void>(),
      onRefresh: vi.fn<() => void>(),
    };
    const onRenameFolder = vi.fn<() => void>();

    expect(buildFolderCommandItems(options).map((item) => item.id)).not.toContain(
      "cmd:rename-folder",
    );

    const items = buildFolderCommandItems({ ...options, onRenameFolder });
    expect(idsFor(items, "relabel")).toEqual(["cmd:rename-folder"]);
    const row = items.find((item) => item.id === "cmd:rename-folder");
    expect(row?.icon).toBe(iconPencilLine);
    row?.run();
    expect(onRenameFolder).toHaveBeenCalledOnce();
  });
});

describe("buildReviewCommandItems", () => {
  const counts = { issueCount: 2, duplicateGroupCount: 1, qualityCount: 4, candidateCount: 3 };

  it("offers only the reviews that have work", () => {
    expect(buildReviewCommandItems(counts)).toEqual([]);

    const items = buildReviewCommandItems({ ...counts, onReviewCandidates: vi.fn<() => void>() });
    expect(items.map((item) => item.id)).toEqual(["cmd:review-candidates"]);
  });

  it("counts what each review has waiting", () => {
    const items = buildReviewCommandItems({
      ...counts,
      onResolveIssues: vi.fn<() => void>(),
      onResolveDuplicates: vi.fn<() => void>(),
      onReviewQuality: vi.fn<() => void>(),
      onReviewCandidates: vi.fn<() => void>(),
    });

    expect(items.map((item) => item.detail)).toEqual([
      "2 flagged",
      "1 group",
      "4 flagged",
      "3 waiting",
    ]);
  });
});

describe("buildFolderPathCommandItems", () => {
  it("copies and reveals the folder it shows", () => {
    const onCopyPath = vi.fn<(path: string) => void>();
    const onRevealInExplorer = vi.fn<(path: string) => void>();
    const [copy, reveal] = buildFolderPathCommandItems({
      folderPath: "C:\\Photos",
      onCopyPath,
      onRevealInExplorer,
    });

    copy.run();
    reveal.run();

    expect(onCopyPath).toHaveBeenCalledWith("C:\\Photos");
    expect(onRevealInExplorer).toHaveBeenCalledWith("C:\\Photos");
  });
});

function viewItems(overrides: Partial<ViewCommandOptions> = {}) {
  return buildViewCommandItems({
    hasGallery: true,
    displayMode: "large",
    onDisplayModeChange: vi.fn<(mode: GalleryDisplayMode) => void>(),
    sort: "name-asc",
    onSortChange: vi.fn<(sort: SortOption) => void>(),
    onToggleSidebar: vi.fn<() => void>(),
    onShowStats: vi.fn<() => void>(),
    onShowJobs: vi.fn<() => void>(),
    ...overrides,
  });
}

describe("buildViewCommandItems", () => {
  it("leaves the gallery rows out when no gallery is on screen", () => {
    expect(viewItems({ hasGallery: false }).map((item) => item.id)).toEqual([
      "cmd:toggle-sidebar",
      "cmd:open-jobs",
    ]);
  });

  it("offers every display mode, with the current one disabled", () => {
    const onDisplayModeChange = vi.fn<(mode: GalleryDisplayMode) => void>();
    const items = viewItems({ onDisplayModeChange });
    const display = items.filter((item) => item.id.startsWith("cmd:display:"));

    expect(display.map((item) => [item.label, Boolean(item.disabled)])).toEqual([
      ["Show large cards", true],
      ["Show small cards", false],
      ["Show a list", false],
    ]);
    display[2].run();
    expect(onDisplayModeChange).toHaveBeenCalledWith("list");
  });

  it("offers every sort, with the current one disabled", () => {
    const onSortChange = vi.fn<(sort: SortOption) => void>();
    const items = viewItems({ onSortChange });
    const sorts = items.filter((item) => item.id.startsWith("cmd:sort:"));

    expect(sorts.map((item) => item.label)).toEqual(
      SORT_OPTIONS.map((option) => `Sort by ${option.label}`),
    );
    expect(sorts.filter((item) => item.disabled).map((item) => item.id)).toEqual([
      "cmd:sort:name-asc",
    ]);
    items.find((item) => item.id === "cmd:sort:size-desc")?.run();
    expect(onSortChange).toHaveBeenCalledWith("size-desc");
  });
});

describe("buildSettingsPageItems", () => {
  it("offers each Settings page once and opens it there", () => {
    const onOpenPage = vi.fn<(target: SettingsPageTarget) => void>();
    const items = buildSettingsPageItems(onOpenPage);
    const pageCount = SETTINGS_SECTIONS.reduce((sum, section) => sum + section.pages.length, 0);

    expect(new Set(items.map((item) => item.id)).size).toBe(pageCount);
    const sampling = items.find((item) => item.label === "Settings: Sampling");
    expect(sampling?.detail).toBe("Vision model");
    sampling?.run();
    expect(onOpenPage).toHaveBeenCalledWith({ section: "vision", page: "sampling" });
  });

  it("names a single-page section without repeating it as the detail", () => {
    const notifications = buildSettingsPageItems(vi.fn()).find(
      (item) => item.label === "Settings: Notifications",
    );

    expect(notifications?.detail).toBeUndefined();
  });
});

function appItems(
  onSetTheme = vi.fn<(theme: ThemePreference) => void>(),
  hideHiddenFolders = false,
  onToggleHiddenFolders = vi.fn<() => void>(),
) {
  return buildAppCommandItems({
    theme: "dark",
    onOpenSettings: vi.fn<() => void>(),
    onOpenShortcuts: vi.fn<() => void>(),
    onSetTheme,
    hideHiddenFolders,
    onToggleHiddenFolders,
  });
}

describe("buildAppCommandItems", () => {
  it("offers the scheme that is not on screen", () => {
    const onSetTheme = vi.fn<(theme: ThemePreference) => void>();
    const toggle = appItems(onSetTheme).find((item) => item.id === "cmd:toggle-theme");

    toggle?.run();

    expect(toggle?.label).toBe("Switch to light theme");
    expect(onSetTheme).toHaveBeenCalledWith("light");
  });

  it("offers the opposite of the hidden-folder setting", () => {
    const onToggle = vi.fn<() => void>();
    const row = (hide: boolean) =>
      appItems(undefined, hide, onToggle).find((item) => item.id === "cmd:toggle-hidden-folders");

    expect(row(false)?.label).toBe("Hide hidden folders");
    expect(row(true)?.label).toBe("Show hidden folders");
    expect(row(true)?.shortcut).toBe("toggleHiddenFolders");
    row(true)?.run();
    expect(onToggle).toHaveBeenCalledOnce();
  });
});

describe("buildManageWorkflowsCommandItem", () => {
  const workflow = (name: string): Workflow => ({ name, steps: [] });

  it("opens the first workflow, or a new one when none are saved", () => {
    const onEditWorkflows = vi.fn<(name: string | null) => void>();

    buildManageWorkflowsCommandItem({
      workflows: [workflow("Prep"), workflow("Caption")],
      onEditWorkflows,
    }).run();
    buildManageWorkflowsCommandItem({ workflows: [], onEditWorkflows }).run();

    expect(onEditWorkflows.mock.calls).toEqual([["Prep"], [null]]);
  });
});

function commandItems(overrides: Partial<CommandOptions> = {}) {
  return buildCommandItems({
    folder: { path: "C:\\Photos\\Lakes", home: "C:\\Photos", parent: "C:\\Photos" },
    folderFound: true,
    onGoHome: vi.fn<() => void>(),
    onNavigate: vi.fn<(path: string) => void>(),
    isFavorite: false,
    onCreateFolder: vi.fn<() => void>(),
    onToggleFavorite: vi.fn<() => void>(),
    onRefresh: vi.fn<() => void>(),
    onCopyPath: vi.fn<(path: string) => void>(),
    onRevealInExplorer: vi.fn<(path: string) => void>(),
    onEditSysprompt: vi.fn<() => void>(),
    workflows: { workflows: [], onEditWorkflows: vi.fn<(name: string | null) => void>() },
    review: {
      issueCount: 1,
      onResolveIssues: vi.fn<() => void>(),
      duplicateGroupCount: 0,
      qualityCount: 0,
      candidateCount: 0,
    },
    settleAllCandidates: {
      count: 2,
      fromSelection: false,
      busy: false,
      onAccept: vi.fn<() => void>(),
      onDelete: vi.fn<() => void>(),
    },
    sidecarSweep: {
      counts: { issue: 1, duplicate: 0, quality: 0, empty_caption: 0 },
      busy: false,
      onSweep: vi.fn<(kind: SidecarKind) => void>(),
    },
    selection: {
      selectionMode: false,
      selectedCount: 0,
      visibleCount: 3,
      busy: false,
      onSelectAll: vi.fn<() => void>(),
      onInvertSelection: vi.fn<() => void>(),
      onMove: vi.fn<() => void>(),
      onCopy: vi.fn<() => void>(),
      onDelete: vi.fn<() => void>(),
    },
    app: {
      theme: "dark",
      onOpenSettings: vi.fn<() => void>(),
      onOpenShortcuts: vi.fn<() => void>(),
      onSetTheme: vi.fn<(theme: ThemePreference) => void>(),
      hideHiddenFolders: false,
      onToggleHiddenFolders: vi.fn<() => void>(),
    },
    ...overrides,
  });
}

describe("buildCommandItems", () => {
  it("lists every command in palette order", () => {
    expect(commandItems().map((item) => item.id)).toEqual([
      "cmd:home-folder",
      "cmd:parent-folder",
      "cmd:new-folder",
      "cmd:favorite-folder",
      "cmd:refresh-folder",
      "cmd:resolve-issues",
      "cmd:accept-all-candidates",
      "cmd:delete-all-candidates",
      "cmd:delete-issue-sidecars",
      "cmd:delete-duplicate-sidecars",
      "cmd:delete-quality-sidecars",
      "cmd:delete-empty_caption-sidecars",
      "cmd:select-all",
      "cmd:invert-selection",
      "cmd:move-selected",
      "cmd:copy-selected",
      "cmd:delete-selected",
      "cmd:edit-sysprompt",
      "cmd:manage-workflows",
      "cmd:copy-path",
      "cmd:open-in-explorer",
      "cmd:settings",
      "cmd:toggle-theme",
      "cmd:toggle-hidden-folders",
      "cmd:keyboard-shortcuts",
    ]);
  });

  it("offers navigation and app commands before a folder is open", () => {
    expect(commandItems({ folder: null }).map((item) => item.id)).toEqual([
      "cmd:home-folder",
      "cmd:parent-folder",
      "cmd:settings",
      "cmd:toggle-theme",
      "cmd:toggle-hidden-folders",
      "cmd:keyboard-shortcuts",
    ]);
  });

  it("keeps only what still works for a folder that has gone missing", () => {
    expect(commandItems({ folderFound: false }).map((item) => item.id)).toEqual([
      "cmd:home-folder",
      "cmd:parent-folder",
      "cmd:refresh-folder",
      "cmd:resolve-issues",
      "cmd:edit-sysprompt",
      "cmd:manage-workflows",
      "cmd:settings",
      "cmd:toggle-theme",
      "cmd:toggle-hidden-folders",
      "cmd:keyboard-shortcuts",
    ]);
  });
});

function sweepItems(overrides: Partial<SidecarSweepOptions> = {}) {
  return buildSidecarSweepItems({
    hasFolder: true,
    counts: { issue: 3, duplicate: 2, quality: 4, empty_caption: 5 },
    busy: false,
    onSweep: vi.fn<(kind: SidecarKind) => void>(),
    ...overrides,
  });
}

describe("buildSidecarSweepItems", () => {
  it("offers nothing without a folder", () => {
    expect(sweepItems({ hasFolder: false })).toEqual([]);
  });

  it("labels each suffix with the trash icon, counts each kind, and sweeps its own kind", () => {
    const onSweep = vi.fn<(kind: SidecarKind) => void>();
    const items = sweepItems({
      counts: { issue: 1, duplicate: 4, quality: 2, empty_caption: 1 },
      onSweep,
    });

    expect(items.map((item) => item.label)).toEqual([
      "Delete all .issue.json files",
      "Delete all .duplicate.json files",
      "Delete all .quality.json files",
      "Delete empty caption files",
    ]);
    expect(items.map((item) => item.detail)).toEqual([
      "1 caption issue file",
      "4 duplicate finding files",
      "2 quality finding files",
      "1 empty caption file",
    ]);
    expect(items.every((item) => item.icon === iconTrash2)).toBe(true);

    const kinds: SidecarKind[] = ["issue", "duplicate", "quality", "empty_caption"];
    items.forEach((item, index) => {
      item.run();
      expect(onSweep).toHaveBeenLastCalledWith(kinds[index]);
    });
  });

  it("disables empty kinds and disables every sweep while busy", () => {
    const [issue, duplicate] = sweepItems({
      counts: { issue: 0, duplicate: 2, quality: 0, empty_caption: 0 },
    });

    expect(issue.disabled).toBe(true);
    expect(issue.detail).toBe("Nothing to delete");
    expect(duplicate.disabled).toBe(false);
    expect(duplicate.detail).toBe("2 duplicate finding files");
    expect(sweepItems({ busy: true }).every((item) => item.disabled)).toBe(true);
  });
});

function settleAllItems(overrides: Partial<SettleAllCandidatesOptions> = {}) {
  return buildSettleAllCandidatesItems({
    hasFolder: true,
    count: 4,
    fromSelection: false,
    busy: false,
    onAccept: vi.fn<() => void>(),
    onDelete: vi.fn<() => void>(),
    ...overrides,
  });
}

describe("buildSettleAllCandidatesItems", () => {
  it("offers nothing without a folder", () => {
    expect(settleAllItems({ hasFolder: false })).toEqual([]);
  });

  it("builds accept and delete rows with icons, counts, and confirmation handlers", () => {
    const onAccept = vi.fn<() => void>();
    const onDelete = vi.fn<() => void>();
    const [accept, remove] = settleAllItems({ onAccept, onDelete });

    expect(accept).toMatchObject({
      id: "cmd:accept-all-candidates",
      section: "commands",
      label: "Accept all staged candidates",
      detail: "4 candidates waiting",
      icon: iconSquareExclamationPoint,
      disabled: false,
    });
    expect(remove).toMatchObject({
      id: "cmd:delete-all-candidates",
      section: "commands",
      label: "Delete all staged candidates",
      detail: "4 candidates waiting",
      icon: iconTrash2,
      disabled: false,
    });

    remove.run();
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onAccept).not.toHaveBeenCalled();

    accept.run();
    expect(onAccept).toHaveBeenCalledTimes(1);
  });

  it("narrows labels and detail to the selection when files are selected", () => {
    const [accept, remove] = settleAllItems({ count: 1, fromSelection: true });

    expect(accept.label).toBe("Accept selected candidates");
    expect(remove.label).toBe("Delete selected candidates");
    expect(remove.detail).toBe("1 candidate in the selection");
  });

  it("disables both rows and explains why when nothing can be settled or a batch is busy", () => {
    const emptySelection = settleAllItems({ count: 0, fromSelection: true });
    expect(emptySelection.map((item) => item.disabled)).toEqual([true, true]);
    expect(emptySelection[0].detail).toBe("No candidates in the selection");

    const emptyFolder = settleAllItems({ count: 0 });
    expect(emptyFolder.map((item) => item.disabled)).toEqual([true, true]);
    expect(emptyFolder[0].detail).toBe("No candidates waiting");

    expect(settleAllItems({ busy: true }).map((item) => item.disabled)).toEqual([true, true]);
  });
});

function selectionItems(overrides: Partial<SelectionCommandOptions> = {}) {
  return buildSelectionCommandItems({
    hasFolder: true,
    selectionMode: false,
    selectedCount: 0,
    visibleCount: 3,
    busy: false,
    onSelectAll: vi.fn<() => void>(),
    onInvertSelection: vi.fn<() => void>(),
    onMove: vi.fn<() => void>(),
    onCopy: vi.fn<() => void>(),
    onDelete: vi.fn<() => void>(),
    ...overrides,
  });
}

describe("buildSelectionCommandItems", () => {
  it("offers nothing without a folder", () => {
    expect(selectionItems({ hasFolder: false })).toEqual([]);
  });

  it("lists selection commands under stable ids and runs each handler", () => {
    const onSelectAll = vi.fn<() => void>();
    const onInvertSelection = vi.fn<() => void>();
    const onMove = vi.fn<() => void>();
    const onCopy = vi.fn<() => void>();
    const onDelete = vi.fn<() => void>();
    const items = selectionItems({
      onSelectAll,
      onInvertSelection,
      onMove,
      onCopy,
      onDelete,
    });

    expect(items.map((item) => item.id)).toEqual([
      "cmd:select-all",
      "cmd:invert-selection",
      "cmd:move-selected",
      "cmd:copy-selected",
      "cmd:delete-selected",
    ]);

    items.forEach((item) => item.run());
    expect(onSelectAll).toHaveBeenCalledTimes(1);
    expect(onInvertSelection).toHaveBeenCalledTimes(1);
    expect(onMove).toHaveBeenCalledTimes(1);
    expect(onCopy).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it("enables and disables actions based on selection mode, counts, and visibility", () => {
    const [selectAll, invert, move, copy, remove] = selectionItems();
    expect(selectAll.disabled).toBe(false);
    expect(invert).toMatchObject({ disabled: true, detail: "Not in selection mode" });
    expect([move.disabled, copy.disabled, remove.disabled]).toEqual([true, true, true]);
    expect(move.detail).toBe("Nothing selected");

    const [, invertActive] = selectionItems({ selectionMode: true });
    expect(invertActive).toMatchObject({
      disabled: false,
      detail: "Swap selected and unselected in this view",
    });

    const [, , moveSel, copySel, removeSel] = selectionItems({
      selectionMode: true,
      selectedCount: 2,
    });
    expect([moveSel.disabled, copySel.disabled, removeSel.disabled]).toEqual([false, false, false]);
    expect(moveSel.detail).toBe("2 selected files");

    const [selectAllDone] = selectionItems({
      selectionMode: true,
      selectedCount: 3,
      visibleCount: 3,
    });
    expect(selectAllDone.disabled).toBe(true);

    const [selectAllEmpty, invertEmpty] = selectionItems({ selectionMode: true, visibleCount: 0 });
    expect(selectAllEmpty).toMatchObject({ disabled: true, detail: "No files in this view" });
    expect(invertEmpty).toMatchObject({ disabled: true, detail: "No files in this view" });
  });

  it("disables every row while a batch action is already running", () => {
    expect(
      selectionItems({ selectionMode: true, selectedCount: 2, busy: true }).every(
        (item) => item.disabled,
      ),
    ).toBe(true);
  });
});

function filterItems(overrides: Partial<FilterCommandOptions> = {}) {
  return buildFilterItems({
    hasFolder: true,
    hasActiveFilters: false,
    mediaType: "all",
    caption: "all",
    file: "all",
    counts: {
      mediaType: { all: 9, image: 6, video: 3, audio: 0 },
      caption: { all: 9, captioned: 5, issue: 1, uncaptioned: 4 },
      file: {
        all: 9,
        edited: 2,
        "not-edited": 7,
        watermarked: 4,
        "not-watermarked": 5,
        duplicates: 0,
        "not-duplicates": 9,
        quality: 0,
        "not-quality": 9,
        candidates: 1,
        "not-candidates": 8,
        starred: 0,
        "not-starred": 9,
      },
    },
    onSelectMediaType: vi.fn<(value: MediaTypeFilter) => void>(),
    onSelectCaption: vi.fn<(value: ItemFilter) => void>(),
    onSelectFile: vi.fn<(value: FileFilter) => void>(),
    onReset: vi.fn<() => void>(),
    ...overrides,
  });
}

describe("buildFilterItems", () => {
  it("offers nothing without a folder", () => {
    expect(filterItems({ hasFolder: false })).toEqual([]);
  });

  it("covers every filter axis and reset with expected labels, icons, details, and handlers", () => {
    const onSelectMediaType = vi.fn<(value: MediaTypeFilter) => void>();
    const onSelectCaption = vi.fn<(value: ItemFilter) => void>();
    const onSelectFile = vi.fn<(value: FileFilter) => void>();
    const rows = filterItems({ onSelectMediaType, onSelectCaption, onSelectFile });

    expect(rows.map((item) => item.id)).toEqual([
      "filter:mediaType:image",
      "filter:mediaType:video",
      "filter:mediaType:audio",
      "filter:caption:captioned",
      "filter:caption:issue",
      "filter:caption:uncaptioned",
      "filter:file:starred",
      "filter:file:not-starred",
      "filter:file:edited",
      "filter:file:not-edited",
      "filter:file:watermarked",
      "filter:file:not-watermarked",
      "filter:file:duplicates",
      "filter:file:not-duplicates",
      "filter:file:quality",
      "filter:file:not-quality",
      "filter:file:candidates",
      "filter:file:not-candidates",
      "filter:reset",
    ]);

    const byId = new Map(rows.map((item) => [item.id, item]));
    expect(byId.get("filter:mediaType:video")?.label).toBe("Videos and GIFs");
    expect(byId.get("filter:caption:uncaptioned")?.label).toBe("Missing caption");
    expect(byId.get("filter:file:candidates")?.label).toBe("ComfyUI candidates");
    expect(byId.get("filter:file:not-watermarked")?.label).toBe("Files not watermarked");
    expect(byId.get("filter:mediaType:image")?.detail).toBe("Media type · 6 files");
    expect(byId.get("filter:caption:issue")?.detail).toBe("Caption status · 1 file");
    expect(byId.get("filter:file:duplicates")).toMatchObject({
      detail: "Files · 0 files",
      disabled: false,
    });
    expect(rows.slice(0, -1).every((item) => item.icon === iconFilter)).toBe(true);
    expect(rows.at(-1)?.icon).toBe(iconFilterX);

    byId.get("filter:mediaType:video")?.run();
    byId.get("filter:file:edited")?.run();
    expect(onSelectMediaType).toHaveBeenCalledWith("video");
    expect(onSelectFile).toHaveBeenCalledWith("edited");
    expect(onSelectCaption).not.toHaveBeenCalled();
  });

  it("marks the active filter inert and enables reset only when filters are active", () => {
    const idleReset = filterItems().at(-1);
    expect(idleReset).toMatchObject({ disabled: true, detail: "No filters active" });

    const onReset = vi.fn<() => void>();
    const activeItems = filterItems({ mediaType: "video", hasActiveFilters: true, onReset });
    expect(activeItems.find((item) => item.id === "filter:mediaType:video")).toMatchObject({
      disabled: true,
      detail: "Media type · already active",
    });
    expect(activeItems.find((item) => item.id === "filter:mediaType:image")?.disabled).toBe(false);

    const activeReset = activeItems.at(-1);
    expect(activeReset).toMatchObject({
      disabled: false,
      detail: "Back to all media, captions, files and ranges",
    });
    activeReset?.run();
    expect(onReset).toHaveBeenCalledTimes(1);
  });
});

describe("quick action search keywords", () => {
  const folderCommandList = () =>
    buildFolderCommandItems({
      folderFound: true,
      isFavorite: false,
      onCreateFolder: vi.fn<() => void>(),
      onToggleFavorite: vi.fn<() => void>(),
      onRefresh: vi.fn<() => void>(),
    });

  const reviewCommandList = () =>
    buildReviewCommandItems({
      issueCount: 2,
      duplicateGroupCount: 1,
      qualityCount: 4,
      candidateCount: 3,
      onResolveIssues: vi.fn<() => void>(),
      onResolveDuplicates: vi.fn<() => void>(),
      onReviewQuality: vi.fn<() => void>(),
      onReviewCandidates: vi.fn<() => void>(),
    });

  it.each([
    [
      "navigation",
      navigationItems,
      [
        ["go home", ["cmd:home-folder"]],
        ["up", ["cmd:parent-folder"]],
      ],
    ],
    [
      "folder",
      folderCommandList,
      [
        ["mkdir", ["cmd:new-folder"]],
        ["bookmark", ["cmd:favorite-folder"]],
        ["reload", ["cmd:refresh-folder"]],
      ],
    ],
    [
      "review",
      reviewCommandList,
      [
        ["warnings", ["cmd:resolve-issues"]],
        ["dedupe", ["cmd:resolve-duplicates"]],
        ["noise", ["cmd:review-quality"]],
        ["side by side", ["cmd:review-candidates"]],
      ],
    ],
    [
      "app",
      () => appItems(),
      [
        ["preferences", ["cmd:settings"]],
        ["port", ["cmd:settings"]],
        ["thumbnail cache", ["cmd:settings"]],
        ["night mode", ["cmd:toggle-theme"]],
        ["hotkeys", ["cmd:keyboard-shortcuts"]],
        ["dotfiles", ["cmd:toggle-hidden-folders"]],
      ],
    ],
    [
      "instructions and workflows",
      () => [
        buildSyspromptCommandItem(vi.fn()),
        buildManageWorkflowsCommandItem({
          workflows: [],
          onEditWorkflows: vi.fn<(name: string | null) => void>(),
        }),
      ],
      [
        ["guidelines", ["cmd:edit-sysprompt"]],
        ["chain", ["cmd:manage-workflows"]],
      ],
    ],
    [
      "sidecar sweeps",
      () => sweepItems(),
      [
        [
          "cleanup",
          [
            "cmd:delete-issue-sidecars",
            "cmd:delete-duplicate-sidecars",
            "cmd:delete-quality-sidecars",
            "cmd:delete-empty_caption-sidecars",
          ],
        ],
        [
          "purge",
          [
            "cmd:delete-issue-sidecars",
            "cmd:delete-duplicate-sidecars",
            "cmd:delete-quality-sidecars",
            "cmd:delete-empty_caption-sidecars",
          ],
        ],
        [
          "sidecar",
          [
            "cmd:delete-issue-sidecars",
            "cmd:delete-duplicate-sidecars",
            "cmd:delete-quality-sidecars",
            "cmd:delete-empty_caption-sidecars",
          ],
        ],
        ["warnings", ["cmd:delete-issue-sidecars"]],
        ["dedupe", ["cmd:delete-duplicate-sidecars"]],
        ["blur", ["cmd:delete-quality-sidecars"]],
        ["blank", ["cmd:delete-empty_caption-sidecars"]],
      ],
    ],
    [
      "settle candidates",
      () => settleAllItems(),
      [
        ["approve", ["cmd:accept-all-candidates"]],
        ["apply", ["cmd:accept-all-candidates"]],
        ["reject", ["cmd:delete-all-candidates"]],
        ["discard", ["cmd:delete-all-candidates"]],
        ["recycle bin", ["cmd:delete-all-candidates"]],
        ["comfyui", ["cmd:accept-all-candidates", "cmd:delete-all-candidates"]],
        ["bulk", ["cmd:accept-all-candidates", "cmd:delete-all-candidates"]],
        ["upscaled", ["cmd:accept-all-candidates", "cmd:delete-all-candidates"]],
      ],
    ],
    [
      "selection",
      () => selectionItems(),
      [
        ["ctrl+a", ["cmd:select-all"]],
        ["reverse", ["cmd:invert-selection"]],
        ["cut", ["cmd:move-selected"]],
        ["clone", ["cmd:copy-selected"]],
        ["recycle", ["cmd:delete-selected"]],
      ],
    ],
  ] as [string, () => QuickActionItem[], [string, string[]][]][])(
    "matches %s search keywords",
    (_group, build, cases) => {
      const items = build();
      for (const [query, expected] of cases) {
        expect(idsFor(items, query)).toEqual(expected);
      }
    },
  );

  it("matches view and filter search keywords", () => {
    const views = viewItems();
    expect(idsFor(views, "statistics")).toContain("cmd:show-stats");
    expect(idsFor(views, "jobs drawer")).toContain("cmd:open-jobs");
    expect(idsFor(views, "collapse sidebar")).toContain("cmd:toggle-sidebar");

    const filters = filterItems({ hasActiveFilters: true });
    expect(idsFor(filters, "unfilter")).toEqual(["filter:reset"]);
    expect(idsFor(filters, "not watermarked")[0]).toBe("filter:file:not-watermarked");
    const missing = filters.find((item) => item.id === "filter:caption:uncaptioned");
    expect(missing?.keywords).toContain("Missing");
    expect(missing?.keywords).toContain("filter");
  });
});

function job(id: string, folder: string, overrides: Partial<Job> = {}): Job {
  return {
    generates: false,
    finished_cleanly: true,
    undoable: false,
    id,
    folder,
    folder_name: folderLeafName(folder),
    job_type: "auto_caption",
    status: "completed",
    effective_status: "completed",
    total: 3,
    processed: 3,
    stats: { total: 3, success: 3 },
    created_at: "2026-01-01T00:00:00Z",
    revision: 1,
    ...overrides,
  };
}

function externalJob(id: string, folder: string): ExternalJob {
  return makeExternalJob({
    id,
    name: `run-${id}`,
    dataset_folder: folder,
    dataset_folder_name: folderLeafName(folder),
  });
}

describe("buildJobItems", () => {
  const folder = "C:\\Data\\gts_dataset";

  it("uses a folder-scoped job id so a history of runs collapses to its newest", () => {
    const items = buildJobItems(
      [job("j1", folder, { job_type: "watermark" }), job("j2", folder)],
      [],
      vi.fn(),
    );

    expect(items.map((item) => item.id)).toEqual([
      quickActionJobFolderId(folder),
      quickActionJobFolderId(folder),
    ]);
    expect(orderQuickActionItems(sections({ jobs: items }))).toHaveLength(1);
  });

  it("keeps the newest run's outcome on the row that survives", () => {
    const items = buildJobItems([job("j1", folder), job("j2", folder)], [], vi.fn());
    const [surviving] = orderQuickActionItems(sections({ jobs: items }));

    expect(surviving.label).toBe("gts_dataset");
    expect(surviving.detail).toBe("Auto-caption · Completed");
  });

  it("keeps its job row alongside a folder row so job status and trainer stay searchable", () => {
    const onNavigate = vi.fn<(path: string) => void>();
    const subfolders = buildSubfolderItems(
      [{ name: "gts_dataset", path: folder, hidden: false, cover: [] }],
      onNavigate,
    );
    const jobs = buildJobItems([job("j1", folder)], [], onNavigate);

    const ordered = orderQuickActionItems(sections({ subfolders, jobs }));

    expect(ordered.map((item) => item.section)).toEqual(["subfolders", "jobs"]);
    expect(idsFor(ordered, "auto-caption")).toEqual([quickActionJobFolderId(folder)]);
  });

  it("opens a live training run's dataset folder", () => {
    const onNavigate = vi.fn<(path: string) => void>();
    const [item] = buildJobItems([], [externalJob("ostris-1", folder)], onNavigate);

    item.run();

    expect(onNavigate).toHaveBeenCalledExactlyOnceWith(folder);
  });

  it("lets a live training run stand for the folder over a finished local job", () => {
    const items = buildJobItems([job("j1", folder)], [externalJob("ostris-1", folder)], vi.fn());
    const [surviving] = orderQuickActionItems(sections({ jobs: items }));

    expect(surviving.detail).toBe("AI-Toolkit · Running");
  });

  it("matches its folder name, and nothing the row does not show", () => {
    const nested = "C:\\Data\\ml\\gts_dataset";
    const items = buildJobItems([job("j1", nested)], [externalJob("ostris-1", nested)], vi.fn());
    const rows = orderQuickActionItems(sections({ jobs: items }));

    expect(items.every((item) => item.keywords === undefined)).toBe(true);
    // "ml" and the ostris run name sit in the path and the job record, never on the row.
    expect(rankQuickActionItems(rows, "ml")).toEqual([]);
    expect(rankQuickActionItems(rows, "run-ostris-1")).toEqual([]);
    expect(flattenGroups(rankQuickActionItems(rows, "gts"))).toHaveLength(1);
  });

  it("keeps selection commands available in the Starred gallery when folder is null", () => {
    const onSelectAll = vi.fn<() => void>();
    const onStarSelection = vi.fn<(starred: boolean) => void>();
    const items = buildCommandItems({
      folder: null,
      starredView: true,
      folderFound: false,
      onGoHome: vi.fn<() => void>(),
      onNavigate: vi.fn<(path: string) => void>(),
      isFavorite: false,
      onCreateFolder: vi.fn<() => void>(),
      onToggleFavorite: vi.fn<() => void>(),
      onRefresh: vi.fn<() => void>(),
      onCopyPath: vi.fn<(path: string) => void>(),
      onRevealInExplorer: vi.fn<(path: string) => void>(),
      onEditSysprompt: vi.fn<() => void>(),
      workflows: { workflows: [], onEditWorkflows: vi.fn<(name: string | null) => void>() },
      review: { issueCount: 0, duplicateGroupCount: 0, qualityCount: 0, candidateCount: 0 },
      settleAllCandidates: {
        count: 0,
        fromSelection: false,
        busy: false,
        onAccept: vi.fn<() => void>(),
        onDelete: vi.fn<() => void>(),
      },
      sidecarSweep: {
        counts: { issue: 0, duplicate: 0, quality: 0, empty_caption: 0 },
        busy: false,
        onSweep: vi.fn<(kind: SidecarKind) => void>(),
      },
      selection: {
        selectionMode: true,
        selectedCount: 2,
        visibleCount: 4,
        busy: false,
        onSelectAll,
        onInvertSelection: vi.fn<() => void>(),
        onMove: vi.fn<() => void>(),
        onCopy: vi.fn<() => void>(),
        onDelete: vi.fn<() => void>(),
        selectionStarred: true,
        onStarSelection,
      },
      app: {
        theme: "dark",
        themePreference: "dark",
        onOpenSettings: vi.fn<() => void>(),
        onOpenShortcuts: vi.fn<() => void>(),
        onSetTheme: vi.fn<() => void>(),
        hideHiddenFolders: false,
        onToggleHiddenFolders: vi.fn<() => void>(),
        onUndoLast: vi.fn<() => void>(),
      },
    });

    const ids = items.map((item) => item.id);
    expect(ids).toContain("cmd:select-all");
    expect(ids).toContain("cmd:star-selected");
    expect(ids).toContain("cmd:move-selected");
    expect(ids).toContain("cmd:system-theme");
    expect(ids).toContain("cmd:undo-last");
  });

  it("matches settings pages via their dedicated keywords", () => {
    const pages = buildSettingsPageItems(vi.fn<(target: SettingsPageTarget) => void>());

    expect(idsFor(pages, "vram")).toContain("cmd:settings:about:performance");
    expect(idsFor(pages, "bounding boxes")).toContain("cmd:settings:appearance:editor");
    expect(idsFor(pages, "desktop")).toContain("cmd:settings:notifications:notifications");
  });
});
