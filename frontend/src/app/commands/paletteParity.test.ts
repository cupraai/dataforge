import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  buildGlobalCommandItems,
  buildPaletteItems,
  type PaletteCommandOptions,
} from "@/app/commands/buildPaletteCommands";
import { browseGroups } from "@/features/command-palette/quickActionResults";
import type { QuickActionItem } from "@/features/command-palette/types";
import type { Workflow } from "@/shared/types";
import { externalJob as makeExternalJob, job as makeJob } from "@/test/fixtures";

interface SerializedRow {
  id: string;
  section: string;
  label: string;
  end?: string;
  detail?: string;
  keywords?: string;
  shortcut?: string;
  searchOnly?: boolean;
  disabled?: boolean;
}

interface SerializedScenario {
  rows: SerializedRow[];
  browseGroups: Array<{ id: string; label: string; itemIds: string[] }>;
}

const SNAPSHOT_PATH = path.resolve(import.meta.dirname, "../../test/paletteBeforeSnapshot.json");

function serializeRow(item: QuickActionItem): SerializedRow {
  const row: SerializedRow = {
    id: item.id,
    section: item.section,
    label: item.label,
  };
  if (item.end !== undefined) row.end = item.end;
  if (item.detail !== undefined) row.detail = item.detail;
  if (item.keywords !== undefined) row.keywords = item.keywords;
  if (item.shortcut !== undefined) row.shortcut = item.shortcut;
  if (item.searchOnly) row.searchOnly = true;
  if (item.disabled) row.disabled = true;
  return row;
}

const SAMPLE_WORKFLOWS: readonly Workflow[] = [
  {
    name: "Prep",
    steps: [
      {
        job_type: "resize",
        on_failed_files: "stop",
        settings: {
          megapixels: 1,
          multiple: 16,
          mode: "larger",
          frame_rate: null,
          reset_size: false,
        },
      },
      { job_type: "strip_metadata", on_failed_files: "stop", settings: {} },
    ],
  },
  {
    name: "Caption",
    steps: [
      {
        job_type: "auto_caption",
        on_failed_files: "continue",
        settings: {
          thinking: "off",
          preserve_thinking: false,
          caption_audio: false,
          caption_format: "text",
        },
      },
    ],
  },
];

const SAMPLE_COUNTS: PaletteCommandOptions["filters"]["counts"] = {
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
    quality: 1,
    "not-quality": 8,
    candidates: 2,
    "not-candidates": 7,
    starred: 3,
    "not-starred": 6,
  },
};

function makeScenarios(): Record<string, PaletteCommandOptions> {
  const noop = () => {};
  const baseFolder = { path: "C:\\Photos\\Lakes", home: "C:\\Photos", parent: "C:\\Photos" };

  return {
    openFolderFull: {
      folder: baseFolder,
      starredView: false,
      onOpenStarred: noop,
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
      onEditCaptionRules: noop,
      onOpenVideoEditor: noop,
      onNewStudioProject: noop,
      startContext: {
        hasFolder: true,
        starting: false,
        itemCount: 5,
        availability: {
          syspromptApplies: false,
          hasCaptionBackup: false,
          comfyRunPresetsAvailable: true,
          comfyShowcasePresetsAvailable: false,
        },
      },
      onRequestStart: noop,
      workflows: {
        workflows: SAMPLE_WORKFLOWS,
        onEditWorkflows: noop,
        onRunWorkflow: noop,
      },
      review: {
        scope: { kind: "selected", fileCount: 2 },
        issueCount: 2,
        onResolveIssues: noop,
        duplicateGroupCount: 1,
        onResolveDuplicates: noop,
        qualityCount: 4,
        onReviewQuality: noop,
        candidateCount: 3,
        onReviewCandidates: noop,
      },
      settleAllCandidates: {
        count: 2,
        fromSelection: true,
        busy: false,
        onAccept: noop,
        onDelete: noop,
      },
      sidecarSweep: {
        counts: { issue: 2, duplicate: 0, quality: 3, empty_caption: 1 },
        busy: false,
        onSweep: noop,
      },
      selection: {
        selectionMode: true,
        selectedCount: 2,
        visibleCount: 5,
        busy: false,
        onSelectAll: noop,
        onInvertSelection: noop,
        onMove: noop,
        onCopy: noop,
        onDelete: noop,
        selectionStarred: false,
        onStarSelection: noop,
      },
      app: {
        theme: "dark",
        themePreference: "dark",
        onOpenSettings: noop,
        onOpenShortcuts: noop,
        onSetTheme: noop,
        hideHiddenFolders: false,
        onToggleHiddenFolders: noop,
        onUndoLast: noop,
      },
      subfolders: [
        {
          name: "SubA",
          path: "C:\\Photos\\Lakes\\SubA",
          hidden: false,
          cover: [],
        },
      ],
      favorites: [{ name: "Fav", path: "C:\\Photos\\Fav" }],
      recentFolderPaths: ["C:\\Photos\\Lakes", "C:\\Photos\\Fav", "C:\\Photos\\Trip"],
      jobs: [
        makeJob({
          id: "j1",
          folder: "C:\\Photos\\Trip",
          folder_name: "Trip",
          job_type: "watermark",
        }),
        makeJob({
          id: "j2",
          folder: "C:\\Photos\\Train",
          folder_name: "Train",
          job_type: "auto_caption",
        }),
      ],
      externalJobs: [
        makeExternalJob({
          id: "ext-1",
          dataset_folder: "C:\\Photos\\Train",
          dataset_folder_name: "Train",
        }),
      ],
      filters: {
        hasActiveFilters: true,
        mediaType: "video",
        caption: "issue",
        file: "not-watermarked",
        counts: SAMPLE_COUNTS,
        onSelectMediaType: noop,
        onSelectCaption: noop,
        onSelectFile: noop,
        onReset: noop,
      },
      view: {
        hasGallery: true,
        displayMode: "large",
        onDisplayModeChange: noop,
        sort: "name-asc",
        onSortChange: noop,
        onToggleSidebar: noop,
        onShowStats: noop,
        onShowJobs: noop,
        cardBadges: "full",
        onCardBadgesChange: noop,
      },
      onOpenSettingsPage: noop,
    },
    homeEmptyFavoriteLight: {
      folder: { path: "C:\\Photos", home: "C:\\Photos", parent: null },
      starredView: false,
      onOpenStarred: noop,
      folderFound: true,
      onGoHome: noop,
      onNavigate: noop,
      isFavorite: true,
      onCreateFolder: noop,
      onRenameFolder: noop,
      onDeleteFolder: noop,
      onToggleFavorite: noop,
      onRefresh: noop,
      onCopyPath: noop,
      onRevealInExplorer: noop,
      onEditSysprompt: noop,
      startContext: {
        hasFolder: true,
        starting: false,
        itemCount: 0,
        availability: {
          syspromptApplies: true,
          hasCaptionBackup: true,
          comfyRunPresetsAvailable: true,
          comfyShowcasePresetsAvailable: true,
        },
      },
      onRequestStart: noop,
      workflows: { workflows: [], onEditWorkflows: noop, onRunWorkflow: noop },
      review: { issueCount: 0, duplicateGroupCount: 0, qualityCount: 0, candidateCount: 0 },
      settleAllCandidates: {
        count: 0,
        fromSelection: false,
        busy: false,
        onAccept: noop,
        onDelete: noop,
      },
      sidecarSweep: {
        counts: { issue: 0, duplicate: 0, quality: 0, empty_caption: 0 },
        busy: false,
        onSweep: noop,
      },
      selection: {
        selectionMode: false,
        selectedCount: 0,
        visibleCount: 0,
        busy: false,
        onSelectAll: noop,
        onInvertSelection: noop,
        onMove: noop,
        onCopy: noop,
        onDelete: noop,
      },
      app: {
        theme: "light",
        themePreference: "system",
        onOpenSettings: noop,
        onOpenShortcuts: noop,
        onSetTheme: noop,
        hideHiddenFolders: true,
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
        counts: SAMPLE_COUNTS,
        onSelectMediaType: noop,
        onSelectCaption: noop,
        onSelectFile: noop,
        onReset: noop,
      },
      view: {
        hasGallery: true,
        displayMode: "list",
        onDisplayModeChange: noop,
        sort: "size-desc",
        onSortChange: noop,
        onToggleSidebar: noop,
        onShowStats: noop,
        cardBadges: "compact",
        onCardBadgesChange: noop,
      },
      onOpenSettingsPage: noop,
    },
    missingFolder: {
      folder: { path: "C:\\Photos\\Gone", home: "C:\\Photos", parent: "C:\\Photos" },
      starredView: false,
      onOpenStarred: noop,
      folderFound: false,
      onGoHome: noop,
      onNavigate: noop,
      isFavorite: false,
      onCreateFolder: noop,
      onToggleFavorite: noop,
      onRefresh: noop,
      onCopyPath: noop,
      onRevealInExplorer: noop,
      onEditSysprompt: noop,
      onEditCaptionRules: noop,
      onOpenVideoEditor: noop,
      onNewStudioProject: noop,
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
      workflows: { workflows: SAMPLE_WORKFLOWS, onEditWorkflows: noop, onRunWorkflow: noop },
      review: { issueCount: 0, duplicateGroupCount: 0, qualityCount: 0, candidateCount: 0 },
      settleAllCandidates: {
        count: 0,
        fromSelection: false,
        busy: false,
        onAccept: noop,
        onDelete: noop,
      },
      sidecarSweep: {
        counts: { issue: 0, duplicate: 0, quality: 0, empty_caption: 0 },
        busy: false,
        onSweep: noop,
      },
      selection: {
        selectionMode: false,
        selectedCount: 0,
        visibleCount: 0,
        busy: false,
        onSelectAll: noop,
        onInvertSelection: noop,
        onMove: noop,
        onCopy: noop,
        onDelete: noop,
      },
      app: {
        theme: "dark",
        themePreference: "system",
        onOpenSettings: noop,
        onOpenShortcuts: noop,
        onSetTheme: noop,
        hideHiddenFolders: false,
        onToggleHiddenFolders: noop,
        onUndoLast: noop,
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
        counts: SAMPLE_COUNTS,
        onSelectMediaType: noop,
        onSelectCaption: noop,
        onSelectFile: noop,
        onReset: noop,
      },
      view: {
        hasGallery: false,
        displayMode: "large",
        onDisplayModeChange: noop,
        sort: "name-asc",
        onSortChange: noop,
        onToggleSidebar: noop,
        onShowStats: noop,
        onShowJobs: noop,
      },
      onOpenSettingsPage: noop,
    },
    starredView: {
      folder: null,
      starredView: true,
      onOpenStarred: noop,
      folderFound: false,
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
        itemCount: 3,
        availability: {
          syspromptApplies: false,
          hasCaptionBackup: false,
          comfyRunPresetsAvailable: false,
          comfyShowcasePresetsAvailable: false,
        },
      },
      onRequestStart: noop,
      workflows: { workflows: SAMPLE_WORKFLOWS, onEditWorkflows: noop, onRunWorkflow: noop },
      review: { issueCount: 0, duplicateGroupCount: 0, qualityCount: 0, candidateCount: 0 },
      settleAllCandidates: {
        count: 0,
        fromSelection: false,
        busy: false,
        onAccept: noop,
        onDelete: noop,
      },
      sidecarSweep: {
        counts: { issue: 0, duplicate: 0, quality: 0, empty_caption: 0 },
        busy: false,
        onSweep: noop,
      },
      selection: {
        selectionMode: true,
        selectedCount: 3,
        visibleCount: 3,
        busy: false,
        onSelectAll: noop,
        onInvertSelection: noop,
        onMove: noop,
        onCopy: noop,
        onDelete: noop,
        selectionStarred: true,
        onStarSelection: noop,
      },
      app: {
        theme: "dark",
        themePreference: "dark",
        onOpenSettings: noop,
        onOpenShortcuts: noop,
        onSetTheme: noop,
        hideHiddenFolders: false,
        onToggleHiddenFolders: noop,
        onUndoLast: noop,
      },
      subfolders: [],
      favorites: [{ name: "Fav", path: "C:\\Photos\\Fav" }],
      recentFolderPaths: [],
      jobs: [],
      externalJobs: [],
      filters: {
        hasActiveFilters: false,
        mediaType: "all",
        caption: "all",
        file: "all",
        counts: SAMPLE_COUNTS,
        onSelectMediaType: noop,
        onSelectCaption: noop,
        onSelectFile: noop,
        onReset: noop,
      },
      view: {
        hasGallery: true,
        displayMode: "small",
        onDisplayModeChange: noop,
        sort: "starred-desc",
        onSortChange: noop,
        onToggleSidebar: noop,
        onShowStats: noop,
        onShowJobs: noop,
        cardBadges: "hidden",
        onCardBadgesChange: noop,
      },
      onOpenSettingsPage: noop,
    },
    noFolder: {
      folder: null,
      starredView: false,
      folderFound: false,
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
      workflows: { workflows: [], onEditWorkflows: noop, onRunWorkflow: noop },
      review: { issueCount: 0, duplicateGroupCount: 0, qualityCount: 0, candidateCount: 0 },
      settleAllCandidates: {
        count: 0,
        fromSelection: false,
        busy: false,
        onAccept: noop,
        onDelete: noop,
      },
      sidecarSweep: {
        counts: { issue: 0, duplicate: 0, quality: 0, empty_caption: 0 },
        busy: false,
        onSweep: noop,
      },
      selection: {
        selectionMode: false,
        selectedCount: 0,
        visibleCount: 0,
        busy: false,
        onSelectAll: noop,
        onInvertSelection: noop,
        onMove: noop,
        onCopy: noop,
        onDelete: noop,
      },
      app: {
        theme: "light",
        themePreference: "light",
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
        counts: SAMPLE_COUNTS,
        onSelectMediaType: noop,
        onSelectCaption: noop,
        onSelectFile: noop,
        onReset: noop,
      },
      view: {
        hasGallery: false,
        displayMode: "large",
        onDisplayModeChange: noop,
        sort: "name-asc",
        onSortChange: noop,
        onToggleSidebar: noop,
        onShowStats: noop,
      },
      onOpenSettingsPage: noop,
    },
  };
}

describe("Palette BEFORE snapshot parity", () => {
  it("matches every row, order, label, detail, end, shortcut, and browse group from the BEFORE snapshot", () => {
    const scenarios = makeScenarios();
    const expected = JSON.parse(fs.readFileSync(SNAPSHOT_PATH, "utf8")) as Record<
      string,
      SerializedScenario
    >;

    for (const [name, input] of Object.entries(scenarios)) {
      const ordered = buildPaletteItems(input);
      const actual: SerializedScenario = {
        rows: ordered.map(serializeRow),
        browseGroups: browseGroups([], ordered).map((group) => ({
          id: group.id,
          label: group.label,
          itemIds: group.items.map((item) => item.id),
        })),
      };
      expect(actual).toEqual(expected[name]);
    }
  });

  it("declares explicit shortcutScope on every shortcut-bearing palette command", () => {
    const items = buildPaletteItems(makeScenarios().openFolderFull);
    const withShortcut = items.filter((item) => item.shortcut !== undefined);

    expect(withShortcut.length).toBeGreaterThan(0);
    for (const item of withShortcut) {
      expect(item.shortcutScope).toMatch(/^(global|local)$/);
    }

    const globalIds = withShortcut
      .filter((item) => item.shortcutScope === "global")
      .map((item) => item.id);
    const localIds = withShortcut
      .filter((item) => item.shortcutScope === "local")
      .map((item) => item.id);

    expect(globalIds).toEqual([
      "cmd:home-folder",
      "cmd:parent-folder",
      "cmd:toggle-sidebar",
      "cmd:new-folder",
      "cmd:settings",
      "cmd:undo-last",
      "cmd:toggle-hidden-folders",
      "cmd:keyboard-shortcuts",
    ]);
    expect(localIds).toEqual([
      "cmd:display:large",
      "cmd:display:small",
      "cmd:display:list",
      "cmd:badges:full",
      "cmd:badges:compact",
      "cmd:badges:hidden",
      "cmd:select-all",
      "cmd:delete-selected",
    ]);

    // buildGlobalCommandItems covers every global shortcut even while the palette is closed.
    const scenario = makeScenarios().openFolderFull;
    const closedGlobalIds = buildGlobalCommandItems({
      ...scenario,
      onToggleSidebar: scenario.view.onToggleSidebar,
    })
      .filter((item) => item.shortcutScope === "global")
      .map((item) => item.id);
    expect(new Set(closedGlobalIds)).toEqual(new Set(globalIds));
  });

  it("preserves explicit disabledReason on blocked rows alongside detail", () => {
    const full = buildPaletteItems(makeScenarios().openFolderFull);
    const byId = new Map(full.map((item) => [item.id, item]));

    expect(byId.get("run:auto_caption")).toMatchObject({
      disabled: true,
      disabledReason: "Create folder instructions to enable auto-captioning.",
      end: "Create folder instructions to enable auto-captioning.",
      detail: "Write missing captions and expand drafts with the local model.",
    });
    expect(byId.get("filter:mediaType:video")).toMatchObject({
      disabled: true,
      disabledReason: "Media type · already active",
      end: "Active",
    });
    expect(byId.get("cmd:delete-duplicate-sidecars")).toMatchObject({
      disabled: true,
      disabledReason: "Nothing to delete",
      danger: true,
    });
  });
});
