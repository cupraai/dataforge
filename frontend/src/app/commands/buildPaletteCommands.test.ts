import { describe, expect, it, vi } from "vite-plus/test";
import { CAPTION_INSTRUCTION_COMMANDS } from "@/features/captions/captionCommands";
import {
  NAVIGATION_COMMANDS,
  createJobNavigationCommands,
  createSubfolderCommands,
  resolveQuickActionCommands,
  type NavigationCommandContext,
} from "@/features/command-palette/navigationCommands";
import {
  orderQuickActionItems,
  rankQuickActionItems,
} from "@/features/command-palette/quickActionResults";
import type { QuickActionItem } from "@/features/command-palette/types";
import {
  FOLDER_COMMANDS,
  FOLDER_PATH_COMMANDS,
  type FolderCommandContext,
} from "@/features/files/folderCommands";
import {
  FILTER_COMMANDS,
  SELECTION_COMMANDS,
  VIEW_COMMANDS,
  type FilterCommandContext,
  type SelectionCommandContext,
  type ViewCommandContext,
} from "@/features/gallery/galleryCommands";
import { MANAGE_WORKFLOWS_COMMAND } from "@/features/operations/operationCommands";
import {
  REVIEW_COMMANDS,
  SETTLE_ALL_CANDIDATES_COMMANDS,
  SIDECAR_SWEEP_COMMANDS,
  type SettleAllCandidatesCommandContext,
  type SidecarSweepCommandContext,
} from "@/features/review/reviewCommands";
import {
  APP_COMMANDS,
  SETTINGS_PAGE_COMMANDS,
  type AppCommandContext,
} from "@/features/settings/settingsCommands";
import {
  SORT_OPTIONS,
  type FileFilter,
  type ItemFilter,
  type MediaTypeFilter,
  type SortOption,
} from "@/entities/folder/query";
import type { SettingsPageTarget } from "@/entities/preferences/settingsPage";
import { SETTINGS_SECTIONS } from "@/features/settings/settingsSections";
import { quickActionJobFolderId } from "@/shared/commands/commandIds";
import {
  iconFilterX,
  iconListFilter,
  iconSquareSplitHorizontal,
  iconTextCursorInput,
  iconTrash2,
} from "@/shared/icons";
import { folderLeafName } from "@/shared/lib/folderPath";
import type {
  ExternalJob,
  GalleryDisplayMode,
  Job,
  SidecarKind,
  ThemePreference,
  Workflow,
} from "@/shared/types";
import { externalJob as makeExternalJob } from "@/test/fixtures";
import { buildPaletteItems, type PaletteCommandOptions } from "./buildPaletteCommands";

function idsFor(items: QuickActionItem[], query: string) {
  return rankQuickActionItems(items, query).map((item) => item.id);
}

function navigationItems(overrides: Partial<NavigationCommandContext> = {}) {
  return resolveQuickActionCommands(NAVIGATION_COMMANDS, {
    parentPath: "C:\\Photos",
    atHome: false,
    onGoHome: vi.fn<() => void>(),
    onNavigate: vi.fn<(path: string) => void>(),
    ...overrides,
  });
}

function folderItems(overrides: Partial<FolderCommandContext> = {}) {
  return resolveQuickActionCommands(FOLDER_COMMANDS, {
    folderFound: true,
    isFavorite: false,
    onCreateFolder: vi.fn<() => void>(),
    onToggleFavorite: vi.fn<() => void>(),
    onRefresh: vi.fn<() => void>(),
    ...overrides,
  });
}

function viewItems(overrides: Partial<ViewCommandContext> = {}) {
  return resolveQuickActionCommands(VIEW_COMMANDS, {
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

function appItems(overrides: Partial<AppCommandContext> = {}) {
  return resolveQuickActionCommands(APP_COMMANDS, {
    theme: "dark",
    onOpenSettings: vi.fn<() => void>(),
    onOpenShortcuts: vi.fn<() => void>(),
    onSetTheme: vi.fn<(theme: ThemePreference) => void>(),
    hideHiddenFolders: false,
    onToggleHiddenFolders: vi.fn<() => void>(),
    ...overrides,
  });
}

function sweepItems(overrides: Partial<SidecarSweepCommandContext> = {}) {
  return resolveQuickActionCommands(SIDECAR_SWEEP_COMMANDS, {
    hasFolder: true,
    counts: { issue: 3, duplicate: 2, quality: 4, empty_caption: 5 },
    busy: false,
    onSweep: vi.fn<(kind: SidecarKind) => void>(),
    ...overrides,
  });
}

function settleAllItems(overrides: Partial<SettleAllCandidatesCommandContext> = {}) {
  return resolveQuickActionCommands(SETTLE_ALL_CANDIDATES_COMMANDS, {
    hasFolder: true,
    count: 4,
    fromSelection: false,
    busy: false,
    onAccept: vi.fn<() => void>(),
    onDelete: vi.fn<() => void>(),
    ...overrides,
  });
}

function selectionItems(overrides: Partial<SelectionCommandContext> = {}) {
  return resolveQuickActionCommands(SELECTION_COMMANDS, {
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

function filterItems(overrides: Partial<FilterCommandContext> = {}) {
  return resolveQuickActionCommands(FILTER_COMMANDS, {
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

function paletteItems(overrides: Partial<PaletteCommandOptions> = {}) {
  const noop = () => {};
  return buildPaletteItems({
    folder: { path: "C:\\Photos\\Lakes", home: "C:\\Photos", parent: "C:\\Photos" },
    folderFound: true,
    onGoHome: noop,
    onNavigate: noop,
    isFavorite: false,
    onCreateFolder: noop,
    onToggleFavorite: noop,
    onRefresh: noop,
    onCopyPath: noop,
    onRevealInExplorer: noop,
    onEditSysprompt: noop,
    startContext: {
      hasFolder: false,
      starting: false,
      itemCount: 0,
      availability: {
        syspromptApplies: false,
        hasCaptionBackup: false,
        comfyRunPresetsAvailable: false,
        comfyShowcasePresetsAvailable: false,
      },
    },
    onRequestStart: noop,
    workflows: { workflows: [], onEditWorkflows: noop },
    review: {
      issueCount: 1,
      onResolveIssues: noop,
      duplicateGroupCount: 0,
      qualityCount: 0,
      candidateCount: 0,
    },
    settleAllCandidates: {
      count: 2,
      fromSelection: false,
      busy: false,
      onAccept: noop,
      onDelete: noop,
    },
    sidecarSweep: {
      counts: { issue: 1, duplicate: 0, quality: 0, empty_caption: 0 },
      busy: false,
      onSweep: noop,
    },
    selection: {
      selectionMode: false,
      selectedCount: 0,
      visibleCount: 3,
      busy: false,
      onSelectAll: noop,
      onInvertSelection: noop,
      onMove: noop,
      onCopy: noop,
      onDelete: noop,
    },
    app: {
      theme: "dark",
      onOpenSettings: noop,
      onOpenShortcuts: noop,
      onSetTheme: noop,
      hideHiddenFolders: false,
      onToggleHiddenFolders: noop,
    },
    subfolders: [],
    favorites: [],
    recentFolderPaths: [],
    jobs: [],
    externalJobs: [],
    filters: {
      hasActiveFilters: false,
      mediaType: "all",
      caption: "all",
      file: "all",
      counts: {
        mediaType: { all: 0, image: 0, video: 0, audio: 0 },
        caption: { all: 0, captioned: 0, issue: 0, uncaptioned: 0 },
        file: {
          all: 0,
          edited: 0,
          "not-edited": 0,
          watermarked: 0,
          "not-watermarked": 0,
          duplicates: 0,
          "not-duplicates": 0,
          quality: 0,
          "not-quality": 0,
          candidates: 0,
          "not-candidates": 0,
          starred: 0,
          "not-starred": 0,
        },
      },
      onSelectMediaType: noop,
      onSelectCaption: noop,
      onSelectFile: noop,
      onReset: noop,
    },
    view: {
      hasGallery: false,
      displayMode: "large",
      onDisplayModeChange: noop,
      onToggleSidebar: noop,
    },
    onOpenSettingsPage: noop,
    ...overrides,
  });
}

describe("domain commands", () => {
  it("resolves folder commands for found, missing, favorite, and empty states", () => {
    expect(folderItems({ folderFound: false }).map((item) => item.id)).toEqual([
      "cmd:refresh-folder",
    ]);

    const onToggleFavorite = vi.fn<() => void>();
    const fav = folderItems({ isFavorite: false, onToggleFavorite }).find(
      (item) => item.id === "cmd:favorite-folder",
    );
    fav?.run();
    expect(fav?.label).toBe("Favorite folder");
    expect(onToggleFavorite).toHaveBeenCalledOnce();

    const unfav = folderItems({ isFavorite: true, onToggleFavorite }).find(
      (item) => item.id === "cmd:unfavorite-folder",
    );
    expect(unfav?.label).toBe("Unfavorite folder");

    const onRenameFolder = vi.fn<() => void>();
    const onDeleteFolder = vi.fn<() => void>();
    const emptyFolder = folderItems({ onRenameFolder, onDeleteFolder });
    expect(idsFor(emptyFolder, "relabel")).toEqual(["cmd:rename-folder"]);
    expect(idsFor(emptyFolder, "rmdir")).toEqual(["cmd:delete-folder"]);
    const rename = emptyFolder.find((item) => item.id === "cmd:rename-folder");
    const remove = emptyFolder.find((item) => item.id === "cmd:delete-folder");
    expect(rename?.icon).toBe(iconTextCursorInput);
    expect(remove?.icon).toBe(iconTrash2);
    expect(remove?.danger).toBe(true);
    rename?.run();
    remove?.run();
    expect(onRenameFolder).toHaveBeenCalledOnce();
    expect(onDeleteFolder).toHaveBeenCalledOnce();
  });

  it("resolves review, folder path, view, settings, app, and workflow commands", () => {
    const reviewCounts = {
      issueCount: 2,
      duplicateGroupCount: 1,
      qualityCount: 4,
      candidateCount: 3,
    };
    expect(resolveQuickActionCommands(REVIEW_COMMANDS, reviewCounts)).toEqual([]);

    const allReview = resolveQuickActionCommands(REVIEW_COMMANDS, {
      ...reviewCounts,
      onResolveIssues: vi.fn<() => void>(),
      onResolveDuplicates: vi.fn<() => void>(),
      onReviewQuality: vi.fn<() => void>(),
      onReviewCandidates: vi.fn<() => void>(),
    });
    expect(allReview.map((item) => item.detail)).toEqual([
      "2 flagged",
      "1 group",
      "4 flagged",
      "3 waiting",
    ]);

    const onCopyPath = vi.fn<(path: string) => void>();
    const onRevealInExplorer = vi.fn<(path: string) => void>();
    const [copy, reveal] = resolveQuickActionCommands(FOLDER_PATH_COMMANDS, {
      folderPath: "C:\\Photos",
      onCopyPath,
      onRevealInExplorer,
    });
    copy.run();
    reveal.run();
    expect(onCopyPath).toHaveBeenCalledWith("C:\\Photos");
    expect(onRevealInExplorer).toHaveBeenCalledWith("C:\\Photos");

    expect(viewItems({ hasGallery: false }).map((item) => item.id)).toEqual([
      "cmd:toggle-sidebar",
      "cmd:open-jobs",
    ]);

    const onDisplayModeChange = vi.fn<(mode: GalleryDisplayMode) => void>();
    const onSortChange = vi.fn<(sort: SortOption) => void>();
    const views = viewItems({ onDisplayModeChange, onSortChange });
    const display = views.filter((item) => item.id.startsWith("cmd:display:"));
    expect(display.map((item) => [item.label, Boolean(item.disabled)])).toEqual([
      ["View: Cards", true],
      ["View: Pictures only", false],
      ["View: List", false],
    ]);
    display[2].run();
    expect(onDisplayModeChange).toHaveBeenCalledWith("list");

    const sorts = views.filter((item) => item.id.startsWith("cmd:sort:"));
    expect(sorts.map((item) => item.label)).toEqual(
      SORT_OPTIONS.map((option) => `Sort by ${option.label}`),
    );
    views.find((item) => item.id === "cmd:sort:size-desc")?.run();
    expect(onSortChange).toHaveBeenCalledWith("size-desc");

    const onOpenPage = vi.fn<(target: SettingsPageTarget) => void>();
    const settingsPages = resolveQuickActionCommands(SETTINGS_PAGE_COMMANDS, { onOpenPage });
    const pageCount = SETTINGS_SECTIONS.reduce((sum, section) => sum + section.pages.length, 0);
    expect(new Set(settingsPages.map((item) => item.id)).size).toBe(pageCount);
    const sampling = settingsPages.find((item) => item.label === "Settings: Sampling");
    expect(sampling?.detail).toBe("Vision model");
    sampling?.run();
    expect(onOpenPage).toHaveBeenCalledWith({ section: "vision", page: "sampling" });
    expect(
      settingsPages.find((item) => item.label === "Settings: Notifications")?.detail,
    ).toBeUndefined();
    expect(idsFor(settingsPages, "vram")).toContain("cmd:settings:about:performance");
    expect(idsFor(settingsPages, "bounding boxes")).toContain("cmd:settings:appearance:editor");
    expect(idsFor(settingsPages, "desktop")).toContain("cmd:settings:notifications:notifications");

    const onSetTheme = vi.fn<(theme: ThemePreference) => void>();
    const onToggleHiddenFolders = vi.fn<() => void>();
    const app = appItems({ onSetTheme, hideHiddenFolders: true, onToggleHiddenFolders });
    const themeToggle = app.find((item) => item.id === "cmd:toggle-theme");
    themeToggle?.run();
    expect(themeToggle?.label).toBe("Switch to light theme");
    expect(onSetTheme).toHaveBeenCalledWith("light");
    const hiddenToggle = app.find((item) => item.id === "cmd:toggle-hidden-folders");
    expect(hiddenToggle?.label).toBe("Show hidden folders");
    expect(hiddenToggle?.shortcut).toBe("toggleHiddenFolders");
    hiddenToggle?.run();
    expect(onToggleHiddenFolders).toHaveBeenCalledOnce();

    const onEditWorkflows = vi.fn<(name: string | null) => void>();
    const workflow = (name: string): Workflow => ({ name, steps: [] });
    resolveQuickActionCommands([MANAGE_WORKFLOWS_COMMAND], {
      workflows: [workflow("Prep"), workflow("Caption")],
      onEditWorkflows,
    })[0].run();
    resolveQuickActionCommands([MANAGE_WORKFLOWS_COMMAND], {
      workflows: [],
      onEditWorkflows,
    })[0].run();
    expect(onEditWorkflows.mock.calls).toEqual([["Prep"], [null]]);
  });

  it("resolves sidecar sweeps, settle candidates, selection, and filters", () => {
    expect(sweepItems({ hasFolder: false })).toEqual([]);
    const onSweep = vi.fn<(kind: SidecarKind) => void>();
    const sweeps = sweepItems({
      counts: { issue: 1, duplicate: 4, quality: 2, empty_caption: 1 },
      onSweep,
    });
    expect(sweeps.map((item) => item.label)).toEqual([
      "Delete all .issue.json files",
      "Delete all .duplicate.json files",
      "Delete all .quality.json files",
      "Delete empty caption files",
    ]);
    expect(sweeps.map((item) => item.detail)).toEqual([
      "1 caption issue file",
      "4 duplicate finding files",
      "2 quality finding files",
      "1 empty caption file",
    ]);
    expect(sweeps.every((item) => item.icon === iconTrash2 && item.danger === true)).toBe(true);
    const kinds: SidecarKind[] = ["issue", "duplicate", "quality", "empty_caption"];
    sweeps.forEach((item, index) => {
      item.run();
      expect(onSweep).toHaveBeenLastCalledWith(kinds[index]);
    });
    expect(sweepItems({ busy: true }).every((item) => item.disabled)).toBe(true);

    expect(settleAllItems({ hasFolder: false })).toEqual([]);
    const onAccept = vi.fn<() => void>();
    const onDelete = vi.fn<() => void>();
    const [accept, remove] = settleAllItems({ onAccept, onDelete });
    expect(accept).toMatchObject({
      id: "cmd:accept-all-candidates",
      section: "review",
      label: "Accept all staged candidates",
      detail: "4 candidates waiting",
      icon: iconSquareSplitHorizontal,
    });
    expect(remove).toMatchObject({
      id: "cmd:delete-all-candidates",
      section: "review",
      label: "Delete all staged candidates",
      detail: "4 candidates waiting",
      icon: iconTrash2,
      danger: true,
    });
    accept.run();
    remove.run();
    expect(onAccept).toHaveBeenCalledOnce();
    expect(onDelete).toHaveBeenCalledOnce();
    const [selAccept, selRemove] = settleAllItems({ count: 1, fromSelection: true });
    expect(selAccept.label).toBe("Accept selected candidates");
    expect(selRemove.detail).toBe("1 candidate in the selection");
    expect(settleAllItems({ count: 0, fromSelection: true })[0].detail).toBe(
      "No candidates in the selection",
    );
    expect(settleAllItems({ busy: true }).every((item) => item.disabled)).toBe(true);

    expect(selectionItems({ hasFolder: false })).toEqual([]);
    const [selectAll, invert, move, copy, del] = selectionItems();
    expect(selectAll.disabled).toBeUndefined();
    expect(invert).toMatchObject({ disabled: true, detail: "Not in selection mode" });
    expect([move.disabled, copy.disabled, del.disabled]).toEqual([true, true, true]);
    expect(move.detail).toBe("Nothing selected");
    expect(
      selectionItems({ selectionMode: true, selectedCount: 2, busy: true }).every(
        (item) => item.disabled,
      ),
    ).toBe(true);

    expect(filterItems({ hasFolder: false })).toEqual([]);
    const onSelectMediaType = vi.fn<(value: MediaTypeFilter) => void>();
    const onSelectFile = vi.fn<(value: FileFilter) => void>();
    const onReset = vi.fn<() => void>();
    const filters = filterItems({ onSelectMediaType, onSelectFile });
    const byId = new Map(filters.map((item) => [item.id, item]));
    expect(byId.get("filter:mediaType:video")?.label).toBe("Filter: Videos and GIFs");
    expect(byId.get("filter:caption:uncaptioned")?.label).toBe("Filter: Missing caption");
    expect(byId.get("filter:file:candidates")?.label).toBe("Filter: ComfyUI candidates");
    expect(byId.get("filter:file:not-watermarked")?.label).toBe("Filter: Files not watermarked");
    expect(filters.slice(0, -1).every((item) => item.icon === iconListFilter)).toBe(true);
    expect(filters.at(-1)?.icon).toBe(iconFilterX);
    byId.get("filter:mediaType:video")?.run();
    byId.get("filter:file:edited")?.run();
    expect(onSelectMediaType).toHaveBeenCalledWith("video");
    expect(onSelectFile).toHaveBeenCalledWith("edited");

    const activeFilters = filterItems({ mediaType: "video", hasActiveFilters: true, onReset });
    expect(activeFilters.find((item) => item.id === "filter:mediaType:video")).toMatchObject({
      disabled: true,
      detail: "Media type · already active",
    });
    activeFilters.at(-1)?.run();
    expect(onReset).toHaveBeenCalledOnce();
  });

  it("matches search keywords across every command section", () => {
    const cases: Array<[QuickActionItem[], Array<[string, string[]]>]> = [
      [
        navigationItems(),
        [
          ["go home", ["cmd:home-folder"]],
          ["up", ["cmd:parent-folder"]],
        ],
      ],
      [
        folderItems(),
        [
          ["mkdir", ["cmd:new-folder"]],
          ["bookmark", ["cmd:favorite-folder"]],
          ["reload", ["cmd:refresh-folder"]],
        ],
      ],
      [
        resolveQuickActionCommands(REVIEW_COMMANDS, {
          issueCount: 2,
          duplicateGroupCount: 1,
          qualityCount: 4,
          candidateCount: 3,
          onResolveIssues: vi.fn<() => void>(),
          onResolveDuplicates: vi.fn<() => void>(),
          onReviewQuality: vi.fn<() => void>(),
          onReviewCandidates: vi.fn<() => void>(),
        }),
        [
          ["warnings", ["cmd:resolve-issues"]],
          ["dedupe", ["cmd:resolve-duplicates"]],
          ["noise", ["cmd:review-quality"]],
          ["side by side", ["cmd:review-candidates"]],
        ],
      ],
      [
        appItems(),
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
        [
          ...resolveQuickActionCommands(CAPTION_INSTRUCTION_COMMANDS, {
            onEditSysprompt: vi.fn<() => void>(),
          }),
          ...resolveQuickActionCommands([MANAGE_WORKFLOWS_COMMAND], {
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
        sweepItems(),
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
          ["warnings", ["cmd:delete-issue-sidecars"]],
          ["dedupe", ["cmd:delete-duplicate-sidecars"]],
          ["blur", ["cmd:delete-quality-sidecars"]],
          ["blank", ["cmd:delete-empty_caption-sidecars"]],
        ],
      ],
      [
        settleAllItems(),
        [
          ["approve", ["cmd:accept-all-candidates"]],
          ["reject", ["cmd:delete-all-candidates"]],
          ["recycle bin", ["cmd:delete-all-candidates"]],
          ["bulk", ["cmd:accept-all-candidates", "cmd:delete-all-candidates"]],
        ],
      ],
      [
        selectionItems(),
        [
          ["ctrl+a", ["cmd:select-all"]],
          ["reverse", ["cmd:invert-selection"]],
          ["cut", ["cmd:move-selected"]],
          ["clone", ["cmd:copy-selected"]],
          ["recycle", ["cmd:delete-selected"]],
        ],
      ],
    ];

    for (const [items, queries] of cases) {
      for (const [query, expected] of queries) {
        expect(idsFor(items, query)).toEqual(expected);
      }
    }

    const views = viewItems();
    expect(idsFor(views, "statistics")).toContain("cmd:show-stats");
    expect(idsFor(views, "jobs drawer")).toContain("cmd:open-jobs");
    expect(idsFor(views, "collapse sidebar")).toContain("cmd:toggle-sidebar");

    const filters = filterItems({ hasActiveFilters: true });
    expect(idsFor(filters, "unfilter")).toEqual(["filter:reset"]);
    expect(idsFor(filters, "not watermarked")[0]).toBe("filter:file:not-watermarked");
  });

  it("collapses job folder history, keeps Starred scoped, and omits missing-folder actions", () => {
    const folder = "C:\\Data\\gts_dataset";
    const makeLocalJob = (id: string, target: string, overrides: Partial<Job> = {}): Job => ({
      generates: false,
      finished_cleanly: true,
      undoable: false,
      id,
      folder: target,
      folder_name: folderLeafName(target),
      job_type: "auto_caption",
      status: "completed",
      effective_status: "completed",
      total: 3,
      processed: 3,
      stats: { total: 3, success: 3 },
      created_at: "2026-01-01T00:00:00Z",
      revision: 1,
      ...overrides,
    });
    const makeExt = (id: string, target: string): ExternalJob =>
      makeExternalJob({
        id,
        name: `run-${id}`,
        dataset_folder: target,
        dataset_folder_name: folderLeafName(target),
      });

    const onNavigate = vi.fn<(path: string) => void>();
    const subRows = resolveQuickActionCommands(
      createSubfolderCommands([{ name: "gts_dataset", path: folder, hidden: false, cover: [] }]),
      { onNavigate },
    );
    const jobRows = resolveQuickActionCommands(
      createJobNavigationCommands(
        [makeLocalJob("j1", folder), makeLocalJob("j2", folder, { job_type: "watermark" })],
        [makeExt("ostris-1", folder)],
      ),
      { onNavigate },
    );
    const ordered = orderQuickActionItems([...subRows, ...jobRows]);
    expect(ordered).toHaveLength(2);
    expect(ordered[1]).toMatchObject({
      id: quickActionJobFolderId(folder),
      end: "AI-Toolkit · Running",
      searchOnly: true,
    });
    expect(rankQuickActionItems(ordered, "run-ostris-1")).toEqual([]);

    const missingIds = paletteItems({ folderFound: false }).map((item) => item.id);
    expect(missingIds).toContain("cmd:refresh-folder");
    expect(missingIds).not.toContain("cmd:new-folder");
    expect(missingIds).not.toContain("cmd:copy-path");

    const starredIds = paletteItems({
      folder: null,
      starredView: true,
      folderFound: false,
      selection: {
        selectionMode: true,
        selectedCount: 2,
        visibleCount: 4,
        busy: false,
        onSelectAll: vi.fn<() => void>(),
        onInvertSelection: vi.fn<() => void>(),
        onMove: vi.fn<() => void>(),
        onCopy: vi.fn<() => void>(),
        onDelete: vi.fn<() => void>(),
        selectionStarred: true,
        onStarSelection: vi.fn<(starred: boolean) => void>(),
      },
      app: {
        theme: "dark",
        themePreference: "dark",
        onOpenSettings: vi.fn<() => void>(),
        onOpenShortcuts: vi.fn<() => void>(),
        onSetTheme: vi.fn<(theme: ThemePreference) => void>(),
        hideHiddenFolders: false,
        onToggleHiddenFolders: vi.fn<() => void>(),
        onUndoLast: vi.fn<() => void>(),
      },
    }).map((item) => item.id);
    expect(starredIds).toContain("cmd:select-all");
    expect(starredIds).toContain("cmd:star-selected");
    expect(starredIds).toContain("cmd:move-selected");
    expect(starredIds).toContain("cmd:system-theme");
    expect(starredIds).toContain("cmd:undo-last");
    expect(starredIds).not.toContain("cmd:new-folder");
    expect(starredIds).not.toContain("cmd:manage-workflows");
  });
});
