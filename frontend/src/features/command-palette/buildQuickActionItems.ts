import {
  folderLeafName,
  folderPathsEqual,
  parentFolderPath,
  normalizeFolderPath,
} from "@/features/folder/lib/folderPath";
import { jobState } from "@/features/jobs/lib/jobInsights";
import { jobIcon, jobTypeLabel } from "@/features/jobs/lib/jobs";
import {
  JOB_TYPE_META,
  JOB_TYPES,
  jobStartBlock,
  jobGroupLabelFor,
  jobTypeIconFor,
  jobTypeLabelFor,
  type JobStartContext,
} from "@/features/jobs/lib/jobMeta";
import { candidateCountPhrase } from "@/features/gallery/lib/settleAllCandidates";
import { EXTERNAL_TRAINER_LABELS, externalJobStatusLabel } from "@/features/jobs/lib/externalJobs";
import { SIDECAR_SWEEP_KINDS, sidecarCountPhrase } from "@/features/gallery/lib/sidecarSweep";
import {
  FILE_FILTER_CHOICES,
  FILTER_AXIS_LABELS,
  FILTER_OPTIONS,
  MEDIA_TYPE_FILTER_OPTIONS,
} from "@/features/gallery/lib/filters";
import {
  SORT_OPTIONS,
  type FileFilter,
  type ItemFilter,
  type MediaTypeFilter,
  type SortOption,
} from "@/features/gallery/lib/query";
import { DISPLAY_MODE_OPTIONS } from "@/features/gallery/lib/displayMode";
import {
  pageTerms,
  SETTINGS_SECTIONS,
  type SettingsPageTarget,
} from "@/features/settings/lib/settingsSections";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import {
  iconActivity,
  iconArrowLeftRight,
  iconArrowUp,
  iconArrowUpRight,
  iconArrowDownWideNarrow,
  iconAnvilBuddy,
  iconChartBar,
  iconClapperboard,
  iconPanelLeftClose,
  iconCode,
  iconCopy,
  iconFiles,
  iconEye,
  iconEyeOff,
  iconCopyCheck,
  iconOctagonAlert,
  iconFolder,
  iconListFilter,
  iconFilterX,
  iconFolderInput,
  iconFolderPlus,
  iconHome,
  iconKeyboard,
  iconListChecks,
  iconMessageSquareWarning,
  iconMoon,
  iconTextCursorInput,
  iconRefresh,
  iconSquareSplitHorizontal,
  iconSettings,
  iconStar,
  iconHeart,
  iconHeartMinus,
  iconHeartPlus,
  iconSun,
  iconTrash2,
  iconUndo2,
  iconWorkflow,
  type AppIcon,
} from "@/shared/icons";
import type {
  CardBadgeMode,
  ExternalJob,
  FolderFavorite,
  FolderResponse,
  GalleryDisplayMode,
  Job,
  JobType,
  SidecarKind,
  Subfolder,
  ThemePreference,
  Workflow,
} from "@/shared/types";
import type { ResolvedTheme } from "@/shared/theme/theme";
import type { QuickActionItem } from "../types";
import { reviewScopeSuffix, type ReviewScope } from "@/features/gallery/lib/reviewScope";
import { fileManagerName } from "@/shared/lib/platform";

export function quickActionFolderId(path: string): string {
  return `folder:${normalizeFolderPath(path)}`;
}

export function quickActionJobFolderId(path: string): string {
  return `job-folder:${normalizeFolderPath(path)}`;
}

export function quickActionRunJobId(type: JobType): string {
  return `run:${type}`;
}

export function folderPathFromQuickActionId(id: string): string | null {
  if (!id.startsWith("folder:")) return null;

  const path = id.slice("folder:".length);
  return path.length > 0 ? path : null;
}

export function folderQuickAction(
  path: string,
  onNavigate: (path: string) => void,
  options: { name?: string; icon?: AppIcon } = {},
): QuickActionItem {
  const normalized = normalizeFolderPath(path);

  return {
    id: quickActionFolderId(normalized),
    section: "goTo",
    label: options.name ?? folderLeafName(normalized),
    end: parentFolderPath(normalized),
    detail: normalized,
    icon: options.icon ?? iconFolder,
    run: () => onNavigate(normalized),
  };
}

export function buildSubfolderItems(
  subfolders: Subfolder[],
  onNavigate: (path: string) => void,
): QuickActionItem[] {
  return subfolders.map((subfolder) =>
    folderQuickAction(subfolder.path, onNavigate, { name: subfolder.name }),
  );
}

export function buildRecentFolderItems(
  recentPaths: string[],
  currentFolder: string | undefined,
  favoritePaths: string[],
  onNavigate: (path: string) => void,
): QuickActionItem[] {
  return recentPaths
    .filter((path) => !currentFolder || !folderPathsEqual(path, currentFolder))
    .filter((path) => !favoritePaths.some((favorite) => folderPathsEqual(favorite, path)))
    .map((path) => folderQuickAction(path, onNavigate));
}

export function buildFavoriteItems(
  favorites: FolderFavorite[],
  onNavigate: (path: string) => void,
): QuickActionItem[] {
  return favorites.map((favorite) =>
    folderQuickAction(favorite.path, onNavigate, {
      name: favorite.name,
      icon: iconHeart,
    }),
  );
}

/**
 * Collapses a folder's job history to its newest/live run while keeping a distinct id from
 * plain folder rows so job status, type, and trainer stay searchable for visited/favorite folders.
 * No keywords: matching the full path showed rows with nothing to highlight.
 */
export function buildJobItems(
  jobs: Job[],
  externalJobs: ExternalJob[],
  onNavigate: (path: string) => void,
): QuickActionItem[] {
  const externalItems = externalJobs
    .filter((job): job is ExternalJob & { dataset_folder: string } => Boolean(job.dataset_folder))
    .map<QuickActionItem>((job) => ({
      id: quickActionJobFolderId(job.dataset_folder),
      section: "goTo",
      label: job.dataset_folder_name || folderLeafName(job.dataset_folder),
      end: `${EXTERNAL_TRAINER_LABELS[job.provider]} · ${externalJobStatusLabel(job)}`,
      searchOnly: true,
      icon: iconActivity,
      run: () => onNavigate(job.dataset_folder),
    }));

  const localItems = jobs.map<QuickActionItem>((job) => ({
    id: quickActionJobFolderId(job.folder),
    section: "goTo",
    label: job.folder_name || folderLeafName(job.folder),
    end: `${jobTypeLabel(job)} · ${jobState(job).label}`,
    searchOnly: true,
    icon: jobIcon(job),
    run: () => onNavigate(job.folder),
  }));

  return [...externalItems, ...localItems];
}

export interface RunJobOptions {
  startContext: JobStartContext;
  onRequestStart: (jobType: JobType) => void;
  /** Saved workflows, each offered as "Run workflow: <name>". */
  workflows?: readonly Workflow[];
  onRunWorkflow?: (name: string) => void;
}

export function quickActionRunWorkflowId(name: string): string {
  return `run-workflow:${name.toLowerCase()}`;
}

export function buildRunJobItems({
  startContext,
  onRequestStart,
  workflows = [],
  onRunWorkflow,
}: RunJobOptions): QuickActionItem[] {
  // Rows that cannot run would push the ones that can out of view.
  if (!startContext.hasFolder) return [];

  const workflowItems = workflows.map<QuickActionItem>((workflow) => ({
    id: quickActionRunWorkflowId(workflow.name),
    section: "workflows",
    label: `Run workflow: ${workflow.name}`,
    detail: workflow.steps.map((step) => jobTypeLabelFor(step.job_type)).join(" → "),
    icon: iconWorkflow,
    keywords: "workflow chain",
    disabled: !startContext.hasFolder || startContext.starting || !onRunWorkflow,
    run: () => onRunWorkflow?.(workflow.name),
  }));
  const jobItems = JOB_TYPES.map<QuickActionItem>((type) => {
    const { blocked, reason } = jobStartBlock(type, startContext);
    const description = JOB_TYPE_META[type].menuDescription;
    return {
      id: quickActionRunJobId(type),
      section: "run",
      label: jobTypeLabelFor(type),
      end: reason ?? jobGroupLabelFor(type),
      detail: description,
      icon: jobTypeIconFor(type),
      disabled: blocked,
      run: () => onRequestStart(type),
    };
  });
  return [...jobItems, ...workflowItems];
}

export interface NavigationCommandOptions {
  parentPath: string | null;
  atHome: boolean;
  onGoHome: () => void;
  onNavigate: (path: string) => void;
  /** The Starred gallery is open, so the row that opens it is off. */
  starredView?: boolean;
  onOpenStarred?: () => void;
}

export function buildNavigationCommandItems({
  parentPath,
  atHome,
  onGoHome,
  onNavigate,
  starredView = false,
  onOpenStarred,
}: NavigationCommandOptions): QuickActionItem[] {
  const starred: QuickActionItem[] = onOpenStarred
    ? [
        {
          id: "cmd:starred",
          section: "goTo",
          label: "Go to starred files",
          detail: "Starred files from every folder",
          icon: iconStar,
          keywords: "star stars favorite favourites bookmarks marked gallery",
          disabled: starredView,
          run: onOpenStarred,
        },
      ]
    : [];
  return [
    {
      id: "cmd:home-folder",
      section: "goTo",
      label: "Home",
      detail: "Go to your home folder",
      icon: iconHome,
      keywords: "root start base top go home",
      shortcut: "homeFolder",
      disabled: atHome,
      run: onGoHome,
    },
    {
      id: "cmd:parent-folder",
      section: "goTo",
      label: "Go to parent folder",
      end: parentPath ?? undefined,
      detail: parentPath ?? "No parent folder",
      icon: iconArrowUp,
      keywords: "up back level higher directory",
      shortcut: "parentFolder",
      disabled: !parentPath,
      run: () => {
        if (parentPath) onNavigate(parentPath);
      },
    },
    ...starred,
  ];
}

export interface FolderCommandOptions {
  folderFound: boolean;
  /** Whether the open folder is a favorite now, which picks the toggle row offered. */
  isFavorite: boolean;
  onCreateFolder: () => void;
  /** Set only while the open folder is empty, which is when the rows appear. */
  onRenameFolder?: () => void;
  onDeleteFolder?: () => void;
  onToggleFavorite: () => void;
  onRefresh: () => void;
}

export function buildFolderCommandItems({
  folderFound,
  isFavorite,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onToggleFavorite,
  onRefresh,
}: FolderCommandOptions): QuickActionItem[] {
  const refresh: QuickActionItem = {
    id: "cmd:refresh-folder",
    section: "app",
    label: "Refresh folder",
    detail: "Reload this folder from disk",
    icon: iconRefresh,
    keywords: "reload rescan sync update reread disk",
    run: onRefresh,
  };

  if (!folderFound) return [refresh];

  return [
    {
      id: "cmd:new-folder",
      section: "app",
      label: "New folder",
      detail: "Create a subfolder here",
      icon: iconFolderPlus,
      keywords: "create make add mkdir directory subfolder",
      shortcut: "newFolder",
      run: onCreateFolder,
    },
    ...(onRenameFolder
      ? [
          {
            id: "cmd:rename-folder",
            section: "app",
            label: "Rename folder",
            detail: "Give this empty folder another name",
            icon: iconTextCursorInput,
            keywords: "name relabel change directory",
            run: onRenameFolder,
          } satisfies QuickActionItem,
        ]
      : []),
    ...(onDeleteFolder
      ? [
          {
            id: "cmd:delete-folder",
            section: "app",
            label: "Delete folder",
            detail: "Remove this empty folder",
            icon: iconTrash2,
            keywords: "remove rmdir trash empty directory",
            run: onDeleteFolder,
          } satisfies QuickActionItem,
        ]
      : []),
    isFavorite
      ? {
          id: "cmd:unfavorite-folder",
          section: "app",
          label: "Unfavorite folder",
          detail: "Remove this folder from favorites",
          icon: iconHeartMinus,
          keywords: "remove unstar unpin bookmark",
          run: onToggleFavorite,
        }
      : {
          id: "cmd:favorite-folder",
          section: "app",
          label: "Favorite folder",
          detail: "Add this folder to favorites",
          icon: iconHeartPlus,
          keywords: "add star pin bookmark",
          run: onToggleFavorite,
        },
    refresh,
  ];
}

/** A row appears only while its callback is set; the panel sets one only when there is work. */
export interface ReviewCommandOptions {
  /** Named in each row's detail when narrower than the folder. */
  scope?: ReviewScope;
  issueCount: number;
  onResolveIssues?: () => void;
  duplicateGroupCount: number;
  onResolveDuplicates?: () => void;
  qualityCount: number;
  onReviewQuality?: () => void;
  candidateCount: number;
  onReviewCandidates?: () => void;
}

export function buildReviewCommandItems({
  issueCount,
  onResolveIssues,
  duplicateGroupCount,
  onResolveDuplicates,
  qualityCount,
  onReviewQuality,
  candidateCount,
  onReviewCandidates,
  scope,
}: ReviewCommandOptions): QuickActionItem[] {
  const items: QuickActionItem[] = [];
  const within = reviewScopeSuffix(scope);

  if (onResolveIssues) {
    items.push({
      id: "cmd:resolve-issues",
      section: "review",
      label: "Resolve caption issues",
      end: `${issueCount}${within}`,
      detail: `${issueCount} flagged${within}`,
      icon: iconMessageSquareWarning,
      keywords: "fix captions problems flagged findings warnings verify review",
      run: onResolveIssues,
    });
  }

  if (onResolveDuplicates) {
    items.push({
      id: "cmd:resolve-duplicates",
      section: "review",
      label: "Resolve duplicates",
      end: `${duplicateGroupCount}${within}`,
      detail: `${duplicateGroupCount} group${duplicateGroupCount === 1 ? "" : "s"}${within}`,
      icon: iconCopyCheck,
      keywords: "dedupe near identical similar copies clones compare review",
      run: onResolveDuplicates,
    });
  }

  if (onReviewQuality) {
    items.push({
      id: "cmd:review-quality",
      section: "review",
      label: "Review quality findings",
      end: `${qualityCount}${within}`,
      detail: `${qualityCount} flagged${within}`,
      icon: iconOctagonAlert,
      keywords: "check quality blur noise soft compression training lora unusable keep delete",
      run: onReviewQuality,
    });
  }

  if (onReviewCandidates) {
    items.push({
      id: "cmd:review-candidates",
      section: "review",
      label: "Review candidates",
      end: `${candidateCount}${within}`,
      detail: `${candidateCount} waiting${within}`,
      icon: iconSquareSplitHorizontal,
      keywords:
        "comfyui upscale upscaled staging staged accept reject approve compare before after side by side",
      run: onReviewCandidates,
    });
  }

  return items;
}

const SIDECAR_SWEEP_COMMANDS: Record<SidecarKind, { label: string; keywords: string }> = {
  issue: {
    label: "Delete all .issue.json files",
    keywords:
      "sidecar caption issues verify findings flags warnings clear remove sweep cleanup purge",
  },
  duplicate: {
    label: "Delete all .duplicate.json files",
    keywords: "sidecar duplicates dedupe findings flags clear remove sweep cleanup purge",
  },
  quality: {
    label: "Delete all .quality.json files",
    keywords: "sidecar quality check findings flags blur noise clear remove sweep cleanup purge",
  },
  empty_caption: {
    label: "Delete empty caption files",
    keywords: "blank caption txt sidecar clear remove sweep cleanup purge",
  },
};

function sidecarSweepDetail(kind: SidecarKind, count: number): string {
  if (count === 0) return "Nothing to delete";
  return sidecarCountPhrase(kind, count);
}

export interface SidecarSweepOptions {
  hasFolder: boolean;
  counts: Record<SidecarKind, number>;
  busy: boolean;
  onSweep: (kind: SidecarKind) => void;
}

export function buildSidecarSweepItems({
  hasFolder,
  counts,
  busy,
  onSweep,
}: SidecarSweepOptions): QuickActionItem[] {
  if (!hasFolder) return [];

  return SIDECAR_SWEEP_KINDS.map((kind) => ({
    id: `cmd:delete-${kind}-sidecars`,
    section: "review",
    label: SIDECAR_SWEEP_COMMANDS[kind].label,
    end: String(counts[kind]),
    detail: sidecarSweepDetail(kind, counts[kind]),
    icon: iconTrash2,
    keywords: SIDECAR_SWEEP_COMMANDS[kind].keywords,
    disabled: busy || counts[kind] === 0,
    run: () => onSweep(kind),
  }));
}

export interface SettleAllCandidatesOptions {
  hasFolder: boolean;
  count: number;
  fromSelection: boolean;
  busy: boolean;
  onAccept: () => void;
  onDelete: () => void;
}

function settleAllCandidatesDetail(count: number, fromSelection: boolean): string {
  if (fromSelection) {
    return count === 0
      ? "No candidates in the selection"
      : `${candidateCountPhrase(count)} in the selection`;
  }
  if (count === 0) return "No candidates waiting";
  return `${candidateCountPhrase(count)} waiting`;
}

export function buildSettleAllCandidatesItems({
  hasFolder,
  count,
  fromSelection,
  busy,
  onAccept,
  onDelete,
}: SettleAllCandidatesOptions): QuickActionItem[] {
  if (!hasFolder) return [];

  const detail = settleAllCandidatesDetail(count, fromSelection);
  const disabled = busy || count === 0;

  return [
    {
      id: "cmd:accept-all-candidates",
      section: "review",
      label: fromSelection ? "Accept selected candidates" : "Accept all staged candidates",
      end: String(count),
      detail,
      icon: iconSquareSplitHorizontal,
      keywords:
        "comfyui upscale upscaled staging staged approve apply keep publish replace bulk batch",
      disabled,
      run: onAccept,
    },
    {
      id: "cmd:delete-all-candidates",
      section: "review",
      label: fromSelection ? "Delete selected candidates" : "Delete all staged candidates",
      end: String(count),
      detail,
      icon: iconTrash2,
      keywords:
        "comfyui upscale upscaled staging staged reject discard remove erase trash recycle bin bulk batch",
      disabled,
      run: onDelete,
    },
  ];
}

export interface SelectionCommandOptions {
  hasFolder: boolean;
  selectionMode: boolean;
  selectedCount: number;
  visibleCount: number;
  busy: boolean;
  onSelectAll: () => void;
  onInvertSelection: () => void;
  onMove: () => void;
  onCopy: () => void;
  onDelete: () => void;
  selectionStarred?: boolean;
  onStarSelection?: (starred: boolean) => void;
}

function selectedCountDetail(count: number): string {
  if (count === 0) return "Nothing selected";
  return `${count} selected file${count === 1 ? "" : "s"}`;
}

export function buildSelectionCommandItems({
  hasFolder,
  selectionMode,
  selectedCount,
  visibleCount,
  busy,
  onSelectAll,
  onInvertSelection,
  onMove,
  onCopy,
  onDelete,
  selectionStarred = false,
  onStarSelection,
}: SelectionCommandOptions): QuickActionItem[] {
  if (!hasFolder) return [];

  const nothingVisible = visibleCount === 0;
  const allVisibleSelected = visibleCount > 0 && selectedCount === visibleCount;
  const canActOnSelection = selectedCount > 0 && !busy;
  const selectionDetail = selectedCountDetail(selectedCount);
  const selectionEnd = selectedCount > 0 ? `${selectedCount} selected` : undefined;
  let invertDetail = "Swap selected and unselected in this view";
  if (!selectionMode) invertDetail = "Not in selection mode";
  else if (nothingVisible) invertDetail = "No files in this view";

  return [
    {
      id: "cmd:select-all",
      section: "app",
      label: "Select all",
      detail: nothingVisible ? "No files in this view" : "Every file in this view",
      icon: iconListChecks,
      keywords: "selection everything check mark ctrl+a",
      shortcut: "selectAll",
      disabled: busy || nothingVisible || allVisibleSelected,
      run: onSelectAll,
    },
    {
      id: "cmd:invert-selection",
      section: "app",
      label: "Invert selection",
      detail: invertDetail,
      icon: iconArrowLeftRight,
      keywords: "selection toggle flip opposite reverse swap",
      disabled: busy || !selectionMode || nothingVisible,
      run: onInvertSelection,
    },
    ...(onStarSelection
      ? [
          {
            id: "cmd:star-selected",
            section: "app",
            label: selectionStarred ? "Unstar selected files" : "Star selected files",
            end: selectionEnd,
            detail: selectionDetail,
            icon: iconStar,
            keywords: "selection star unstar favorite bookmark mark",
            disabled: !canActOnSelection,
            run: () => onStarSelection(!selectionStarred),
          } satisfies QuickActionItem,
        ]
      : []),
    {
      id: "cmd:move-selected",
      section: "app",
      label: "Move selected files",
      end: selectionEnd,
      detail: selectionDetail,
      icon: iconFolderInput,
      keywords: "selection transfer relocate cut send",
      disabled: !canActOnSelection,
      run: onMove,
    },
    {
      id: "cmd:copy-selected",
      section: "app",
      label: "Copy selected files",
      end: selectionEnd,
      detail: selectionDetail,
      icon: iconFiles,
      keywords: "selection transfer duplicate clone send",
      disabled: !canActOnSelection,
      run: onCopy,
    },
    {
      id: "cmd:delete-selected",
      section: "app",
      label: "Delete selected files",
      end: selectionEnd,
      detail: selectionDetail,
      icon: iconTrash2,
      keywords: "selection remove erase discard trash recycle bin",
      shortcut: "deleteSelection",
      disabled: !canActOnSelection,
      run: onDelete,
    },
  ];
}

export function buildSyspromptCommandItem(onEditSysprompt: () => void): QuickActionItem {
  return {
    id: "cmd:edit-sysprompt",
    section: "app",
    label: "Edit system prompt",
    detail: "The captioning instructions for this folder",
    icon: iconCode,
    keywords: "sysprompt instructions captioning rules guidelines template",
    run: onEditSysprompt,
  };
}

export function buildCaptionRulesCommandItem(onEditCaptionRules: () => void): QuickActionItem {
  return {
    id: "cmd:edit-caption-rules",
    section: "app",
    label: "Edit caption rules",
    detail: "Lint rules for captions in this folder",
    icon: iconCode,
    keywords: "caption rules lint yaml validation instructions",
    run: onEditCaptionRules,
  };
}

export function buildVideoEditorCommandItem(onOpenVideoEditor: () => void): QuickActionItem {
  return {
    id: "cmd:open-video-editor",
    section: "app",
    label: "Open video editor",
    detail: "Start a multi-track video project in this folder",
    icon: iconClapperboard,
    keywords: "video editor timeline cut edit clip project compose",
    run: onOpenVideoEditor,
  };
}

export interface ManageWorkflowsCommandOptions {
  workflows: readonly Workflow[];
  /** Opens the editor on `name`, or on a new workflow when null. */
  onEditWorkflows: (name: string | null) => void;
}

/** Opens the editor as the toolbar menu does: on the first workflow, or a new one when none. */
export function buildManageWorkflowsCommandItem({
  workflows,
  onEditWorkflows,
}: ManageWorkflowsCommandOptions): QuickActionItem {
  const first = workflows.at(0);
  return {
    id: "cmd:manage-workflows",
    section: "workflows",
    label: "Manage workflows...",
    detail: first ? "Edit, reorder, or create saved job chains" : "Create a saved job chain",
    icon: iconWorkflow,
    keywords: "workflow chain pipeline steps edit new create delete rename",
    run: () => onEditWorkflows(first?.name ?? null),
  };
}

export interface FolderPathCommandOptions {
  folderPath: string;
  onCopyPath: (path: string) => void;
  onRevealInExplorer: (path: string) => void;
}

export function buildFolderPathCommandItems({
  folderPath,
  onCopyPath,
  onRevealInExplorer,
}: FolderPathCommandOptions): QuickActionItem[] {
  return [
    {
      id: "cmd:copy-path",
      section: "app",
      label: "Copy folder path",
      detail: folderPath,
      icon: iconCopy,
      keywords: "clipboard location directory address",
      run: () => onCopyPath(folderPath),
    },
    {
      id: "cmd:open-in-explorer",
      section: "app",
      label: `Open in ${fileManagerName()}`,
      detail: folderPath,
      icon: iconArrowUpRight,
      keywords: "reveal show windows finder file manager browse disk",
      run: () => onRevealInExplorer(folderPath),
    },
  ];
}

export interface AppCommandOptions {
  /** The scheme on screen now, so the toggle can name the other one. */
  theme: ResolvedTheme;
  /** The stored preference; offered a "System theme" reset when explicitly overridden. */
  themePreference?: ThemePreference;
  onOpenSettings: () => void;
  onOpenShortcuts: () => void;
  onSetTheme: (theme: ThemePreference) => void;
  /** Whether hidden folders are left out of folder lists now, which picks the row's wording. */
  hideHiddenFolders: boolean;
  onToggleHiddenFolders: () => void;
  onUndoLast?: () => void;
}

export function buildAppCommandItems({
  theme,
  themePreference,
  onOpenSettings,
  onOpenShortcuts,
  onSetTheme,
  hideHiddenFolders,
  onToggleHiddenFolders,
  onUndoLast,
}: AppCommandOptions): QuickActionItem[] {
  const other = theme === "dark" ? "light" : "dark";
  return [
    {
      id: "cmd:settings",
      section: "app",
      label: "Settings...",
      detail: "Theme, server addresses, and the thumbnail cache",
      icon: iconSettings,
      keywords: "preferences options configure port url vision comfyui ai-toolkit fizgig",
      shortcut: "settings",
      run: onOpenSettings,
    },
    {
      id: "cmd:toggle-theme",
      section: "app",
      label: `Switch to ${other} theme`,
      detail: "Change the color scheme",
      icon: other === "light" ? iconSun : iconMoon,
      keywords: "appearance color scheme dark mode light mode night mode day mode toggle",
      run: () => onSetTheme(other),
    },
    ...(themePreference && themePreference !== "system"
      ? [
          {
            id: "cmd:system-theme",
            section: "app",
            label: "Use system theme",
            detail: "Follow the operating system color scheme",
            icon: iconSun,
            keywords: "appearance color scheme auto os default dark light",
            run: () => onSetTheme("system"),
          } satisfies QuickActionItem,
        ]
      : []),
    ...(onUndoLast
      ? [
          {
            id: "cmd:undo-last",
            section: "app",
            label: "Undo last delete or move",
            detail: "Restore the most recent reversible file action",
            icon: iconUndo2,
            keywords: "undo restore revert recycle bin trash move delete",
            shortcut: "undoLast",
            run: onUndoLast,
          } satisfies QuickActionItem,
        ]
      : []),
    {
      id: "cmd:toggle-hidden-folders",
      section: "app",
      label: hideHiddenFolders ? "Show hidden folders" : "Hide hidden folders",
      detail: "Folders named with a leading dot, or marked hidden by the system",
      icon: hideHiddenFolders ? iconEye : iconEyeOff,
      keywords: "dot dotfiles hidden attribute system visible invisible toggle directories",
      shortcut: "toggleHiddenFolders",
      run: onToggleHiddenFolders,
    },
    {
      id: "cmd:keyboard-shortcuts",
      section: "app",
      label: "Keyboard shortcuts",
      detail: "Every key the app responds to",
      icon: iconKeyboard,
      keywords: "hotkeys keys bindings cheat sheet help keymap",
      shortcut: "shortcuts",
      run: onOpenShortcuts,
    },
  ];
}

export interface ViewCommandOptions {
  /** A gallery is on screen: an open folder or the Starred view. */
  hasGallery: boolean;
  displayMode: GalleryDisplayMode;
  onDisplayModeChange: (mode: GalleryDisplayMode) => void;
  sort: SortOption;
  onSortChange: (sort: SortOption) => void;
  onToggleSidebar: () => void;
  onShowStats: () => void;
  onShowJobs?: () => void;
  cardBadges?: CardBadgeMode;
  onCardBadgesChange?: (mode: CardBadgeMode) => void;
}

const CARD_BADGE_OPTIONS: readonly {
  value: CardBadgeMode;
  shortcut: "badgesFull" | "badgesCompact" | "badgesHidden";
}[] = [
  { value: "full", shortcut: "badgesFull" },
  { value: "compact", shortcut: "badgesCompact" },
  { value: "hidden", shortcut: "badgesHidden" },
];

/** The sidebar, the jobs drawer, and with a gallery its display, sort and statistics. */
export function buildViewCommandItems({
  hasGallery,
  displayMode,
  onDisplayModeChange,
  sort,
  onSortChange,
  onToggleSidebar,
  onShowStats,
  onShowJobs,
  cardBadges,
  onCardBadgesChange,
}: ViewCommandOptions): QuickActionItem[] {
  const panels: QuickActionItem[] = [
    {
      id: "cmd:toggle-sidebar",
      section: "view",
      // The sidebar keeps its own open state, so the row cannot say which way it goes.
      label: "Toggle folder sidebar",
      detail: "Show or hide favorites and recent folders",
      icon: iconPanelLeftClose,
      keywords: "collapse sidebar expand sidebar hide sidebar show sidebar panel navigation",
      shortcut: "toggleSidebar",
      run: onToggleSidebar,
    },
  ];
  if (onShowJobs) {
    panels.push({
      id: "cmd:open-jobs",
      section: "view",
      label: "Open jobs",
      detail: "Running, queued and finished jobs",
      icon: iconAnvilBuddy,
      keywords: "drawer queue history automation progress",
      run: onShowJobs,
    });
  }
  if (!hasGallery) return panels;

  return [
    ...panels,
    {
      id: "cmd:show-stats",
      section: "view",
      label: "Show statistics",
      detail: "Counts, sizes and caption words across this folder",
      icon: iconChartBar,
      keywords: "stats charts overview histogram words resolution duration",
      run: onShowStats,
    },
    ...DISPLAY_MODE_OPTIONS.map((option): QuickActionItem => ({
      id: `cmd:display:${option.value}`,
      section: "view",
      label: `View: ${SHORTCUTS[option.shortcut].label}`,
      detail: "Gallery display",
      icon: option.icon,
      keywords: "view layout grid cards list display",
      shortcut: option.shortcut,
      disabled: option.value === displayMode,
      run: () => onDisplayModeChange(option.value),
    })),
    ...(onCardBadgesChange
      ? CARD_BADGE_OPTIONS.map((option): QuickActionItem => ({
          id: `cmd:badges:${option.value}`,
          section: "view",
          label: `Badges: ${SHORTCUTS[option.shortcut].label}`,
          detail: "Card badges",
          searchOnly: true,
          icon: iconOctagonAlert,
          keywords: "badges pills overlays tags cards full compact hide",
          shortcut: option.shortcut,
          disabled: option.value === cardBadges,
          run: () => onCardBadgesChange(option.value),
        }))
      : []),
    ...SORT_OPTIONS.map((option): QuickActionItem => ({
      id: `cmd:sort:${option.value}`,
      section: "view",
      label: `Sort by ${option.label}`,
      detail: "Gallery order",
      icon: iconArrowDownWideNarrow,
      keywords: "order arrange sort",
      disabled: option.value === sort,
      run: () => onSortChange(option.value),
    })),
  ];
}

/** One row per Settings page; a page in a multi-page section names the section too. */
export function buildSettingsPageItems(
  onOpenPage: (target: SettingsPageTarget) => void,
): QuickActionItem[] {
  return SETTINGS_SECTIONS.flatMap((section) =>
    section.pages.map((page): QuickActionItem => ({
      id: `cmd:settings:${section.id}:${page.id}`,
      section: "settings",
      label: `Settings: ${page.label}`,
      detail: section.pages.length > 1 ? section.label : undefined,
      icon: section.icon,
      keywords: ["preferences options", section.label, page.keywords, ...pageTerms(page)]
        .filter(Boolean)
        .join(" "),
      run: () => onOpenPage({ section: section.id, page: page.id }),
    })),
  );
}

export interface CommandOptions {
  folder: Pick<FolderResponse, "path" | "home" | "parent"> | null;
  starredView?: boolean;
  onOpenStarred?: () => void;
  /** False once the open folder has gone missing on disk. */
  folderFound: boolean;
  onGoHome: () => void;
  onNavigate: (path: string) => void;
  /** Whether the open folder is a favorite now. */
  isFavorite: boolean;
  onCreateFolder: () => void;
  onRenameFolder?: () => void;
  onDeleteFolder?: () => void;
  onToggleFavorite: () => void;
  onRefresh: () => void;
  onCopyPath: (path: string) => void;
  onRevealInExplorer: (path: string) => void;
  onEditSysprompt: () => void;
  onEditCaptionRules?: () => void;
  onOpenVideoEditor?: () => void;
  workflows: ManageWorkflowsCommandOptions;
  review: ReviewCommandOptions;
  settleAllCandidates: Omit<SettleAllCandidatesOptions, "hasFolder">;
  sidecarSweep: Omit<SidecarSweepOptions, "hasFolder">;
  selection: Omit<SelectionCommandOptions, "hasFolder">;
  app: AppCommandOptions;
}

/** Every command row, in palette order. */
export function buildCommandItems({
  folder,
  starredView,
  onOpenStarred,
  folderFound,
  onGoHome,
  onNavigate,
  isFavorite,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onToggleFavorite,
  onRefresh,
  onCopyPath,
  onRevealInExplorer,
  onEditSysprompt,
  onEditCaptionRules,
  onOpenVideoEditor,
  workflows,
  review,
  settleAllCandidates,
  sidecarSweep,
  selection,
  app,
}: CommandOptions): QuickActionItem[] {
  const navigation = buildNavigationCommandItems({
    parentPath: folder?.parent ?? null,
    atHome: Boolean(folder && folderFound && folderPathsEqual(folder.path, folder.home)),
    onGoHome,
    onNavigate,
    starredView,
    onOpenStarred,
  });

  const appCommands = buildAppCommandItems(app);

  if (!folder) {
    return [
      ...navigation,
      ...(starredView ? buildSelectionCommandItems({ ...selection, hasFolder: true }) : []),
      ...appCommands,
    ];
  }

  return [
    ...navigation,
    ...buildFolderCommandItems({
      folderFound,
      isFavorite,
      onCreateFolder,
      onRenameFolder,
      onDeleteFolder,
      onToggleFavorite,
      onRefresh,
    }),
    ...(folderFound && onOpenVideoEditor ? [buildVideoEditorCommandItem(onOpenVideoEditor)] : []),
    ...buildReviewCommandItems(review),
    ...buildSettleAllCandidatesItems({ ...settleAllCandidates, hasFolder: folderFound }),
    ...buildSidecarSweepItems({ ...sidecarSweep, hasFolder: folderFound }),
    ...buildSelectionCommandItems({ ...selection, hasFolder: folderFound }),
    buildSyspromptCommandItem(onEditSysprompt),
    ...(onEditCaptionRules ? [buildCaptionRulesCommandItem(onEditCaptionRules)] : []),
    buildManageWorkflowsCommandItem(workflows),
    ...(folderFound
      ? buildFolderPathCommandItems({ folderPath: folder.path, onCopyPath, onRevealInExplorer })
      : []),
    ...appCommands,
  ];
}

type FilterAxis = keyof typeof FILTER_AXIS_LABELS;

interface FilterOption<T extends string> {
  value: T;
  label: string;
  ariaLabel: string;
}

export interface FilterCommandOptions {
  hasFolder: boolean;
  hasActiveFilters: boolean;
  mediaType: MediaTypeFilter;
  caption: ItemFilter;
  file: FileFilter;
  counts: {
    mediaType: Readonly<Record<MediaTypeFilter, number>>;
    caption: Readonly<Record<ItemFilter, number>>;
    file: Readonly<Record<FileFilter, number>>;
  };
  onSelectMediaType: (value: MediaTypeFilter) => void;
  onSelectCaption: (value: ItemFilter) => void;
  onSelectFile: (value: FileFilter) => void;
  onReset: () => void;
}

/**
 * One row per option the filter menu offers, minus each axis's "all" entry: picking "all"
 * is what Reset does.
 */
function filterAxisItems<T extends string>(
  axis: FilterAxis,
  options: ReadonlyArray<FilterOption<T>>,
  active: T,
  counts: Readonly<Record<T, number>>,
  onSelect: (value: T) => void,
): QuickActionItem[] {
  const axisLabel = FILTER_AXIS_LABELS[axis];

  return options
    .filter((option) => option.value !== "all")
    .map((option) => {
      const isActive = option.value === active;
      const count = counts[option.value];

      return {
        id: `filter:${axis}:${option.value}`,
        section: "filters",
        label: `Filter: ${option.ariaLabel}`,
        end: isActive ? "Active" : String(count),
        detail: isActive
          ? `${axisLabel} · already active`
          : `${axisLabel} · ${count} file${count === 1 ? "" : "s"}`,
        icon: iconListFilter,
        keywords: `filter show only hide others ${option.value.startsWith("not-") ? "not exclude without " : ""}${option.label}`,
        disabled: isActive,
        run: () => onSelect(option.value),
      };
    });
}

export function buildFilterItems({
  hasFolder,
  hasActiveFilters,
  mediaType,
  caption,
  file,
  counts,
  onSelectMediaType,
  onSelectCaption,
  onSelectFile,
  onReset,
}: FilterCommandOptions): QuickActionItem[] {
  if (!hasFolder) return [];

  return [
    ...filterAxisItems(
      "mediaType",
      MEDIA_TYPE_FILTER_OPTIONS,
      mediaType,
      counts.mediaType,
      onSelectMediaType,
    ),
    ...filterAxisItems("caption", FILTER_OPTIONS, caption, counts.caption, onSelectCaption),
    ...filterAxisItems("file", FILE_FILTER_CHOICES, file, counts.file, onSelectFile),
    {
      id: "filter:reset",
      section: "filters",
      label: "Reset all filters",
      // Search is separate state with its own clear button, so it is not swept up here.
      detail: hasActiveFilters
        ? "Back to all media, captions, files and ranges"
        : "No filters active",
      icon: iconFilterX,
      keywords: "clear remove unfilter show everything all files",
      disabled: !hasActiveFilters,
      run: onReset,
    },
  ];
}
