import { CAPTION_INSTRUCTION_COMMANDS } from "@/features/captions/captionCommands";
import {
  NAVIGATION_COMMANDS,
  createFavoriteCommands,
  createJobNavigationCommands,
  createRecentFolderCommands,
  createSubfolderCommands,
  resolveQuickActionCommands,
  commandToQuickActionItem,
} from "@/features/command-palette/navigationCommands";
import { orderQuickActionItems } from "@/features/command-palette/quickActionResults";
import type { QuickActionItem } from "@/features/command-palette/types";
import {
  FOLDER_COMMANDS,
  FOLDER_PATH_COMMANDS,
  NEW_STUDIO_PROJECT_COMMAND,
  OPEN_VIDEO_EDITOR_COMMAND,
} from "@/features/files/folderCommands";
import {
  FILTER_COMMANDS,
  SELECTION_COMMANDS,
  TOGGLE_SIDEBAR_COMMAND,
  VIEW_COMMANDS,
  type FilterCommandContext,
  type SelectionCommandContext,
  type ViewCommandContext,
} from "@/features/gallery/galleryCommands";
import {
  MANAGE_WORKFLOWS_COMMAND,
  RUN_JOB_COMMANDS,
  createWorkflowRunCommands,
  type ManageWorkflowsCommandContext,
} from "@/features/operations/operationCommands";
import {
  REVIEW_COMMANDS,
  SETTLE_ALL_CANDIDATES_COMMANDS,
  SIDECAR_SWEEP_COMMANDS,
  type ReviewCommandContext,
  type SettleAllCandidatesCommandContext,
  type SidecarSweepCommandContext,
} from "@/features/review/reviewCommands";
import {
  APP_COMMANDS,
  SETTINGS_PAGE_COMMANDS,
  type AppCommandContext,
} from "@/features/settings/settingsCommands";
import type { JobStartContext } from "@/entities/operation/jobMeta";
import type { SettingsPageTarget } from "@/entities/preferences/settingsPage";
import { folderPathsEqual } from "@/shared/lib/folderPath";
import type {
  ExternalJob,
  FolderFavorite,
  FolderResponse,
  Job,
  OperationId,
  Subfolder,
} from "@/shared/types";

export interface PaletteCommandOptions {
  folder: Pick<FolderResponse, "path" | "home" | "parent"> | null;
  starredView?: boolean;
  onOpenStarred?: () => void;
  /** False once the open folder has gone missing on disk. */
  folderFound: boolean;
  onGoHome: () => void;
  onNavigate: (path: string) => void;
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
  onNewStudioProject?: () => void;
  startContext: JobStartContext;
  onRequestStart: (jobType: OperationId) => void;
  workflows: ManageWorkflowsCommandContext & { onRunWorkflow?: (name: string) => void };
  review: ReviewCommandContext;
  settleAllCandidates: Omit<SettleAllCandidatesCommandContext, "hasFolder">;
  sidecarSweep: Omit<SidecarSweepCommandContext, "hasFolder">;
  selection: Omit<SelectionCommandContext, "hasFolder">;
  app: AppCommandContext;
  subfolders: readonly Subfolder[];
  favorites: readonly FolderFavorite[];
  recentFolderPaths: readonly string[];
  jobs: readonly Job[];
  externalJobs: readonly ExternalJob[];
  filters: Omit<FilterCommandContext, "hasFolder">;
  view: ViewCommandContext;
  onOpenSettingsPage: (target: SettingsPageTarget) => void;
}

export type GlobalShortcutCommandOptions = Pick<
  PaletteCommandOptions,
  | "folder"
  | "starredView"
  | "onOpenStarred"
  | "folderFound"
  | "onGoHome"
  | "onNavigate"
  | "isFavorite"
  | "onCreateFolder"
  | "onRenameFolder"
  | "onDeleteFolder"
  | "onToggleFavorite"
  | "onRefresh"
  | "app"
> & {
  onToggleSidebar: () => void;
};

/**
 * Resolves only the commands that carry `shortcutScope: "global"` (navigation, folder creation,
 * app shortcuts, and sidebar toggle), so global shortcuts stay active while the palette is closed.
 */
export function buildGlobalCommandItems({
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
  app,
  onToggleSidebar,
}: GlobalShortcutCommandOptions): QuickActionItem[] {
  const navigation = resolveQuickActionCommands(NAVIGATION_COMMANDS, {
    parentPath: folder?.parent ?? null,
    atHome: Boolean(folder && folderFound && folderPathsEqual(folder.path, folder.home)),
    onGoHome,
    onNavigate,
    starredView,
    onOpenStarred,
  });

  const folderCommands = folder
    ? resolveQuickActionCommands(FOLDER_COMMANDS, {
        folderFound,
        isFavorite,
        onCreateFolder,
        onRenameFolder,
        onDeleteFolder,
        onToggleFavorite,
        onRefresh,
      })
    : [];

  const toggleSidebar = commandToQuickActionItem(TOGGLE_SIDEBAR_COMMAND, { onToggleSidebar });

  return [
    ...navigation,
    ...folderCommands,
    ...resolveQuickActionCommands(APP_COMMANDS, app),
    ...(toggleSidebar ? [toggleSidebar] : []),
  ];
}

/** Resolves every palette section from unified `Command<Context>` declarations in palette order. */
export function buildPaletteItems(options: PaletteCommandOptions): QuickActionItem[] {
  const {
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
    onNewStudioProject,
    startContext,
    onRequestStart,
    workflows,
    review,
    settleAllCandidates,
    sidecarSweep,
    selection,
    app,
    subfolders,
    favorites,
    recentFolderPaths,
    jobs,
    externalJobs,
    filters,
    view,
    onOpenSettingsPage,
  } = options;

  const hasGallery = (Boolean(folder) && folderFound) || Boolean(starredView);
  const navCtx = { onNavigate };
  const favoritePaths = favorites.map((favorite) => favorite.path);

  const runJobItems = resolveQuickActionCommands(RUN_JOB_COMMANDS, {
    startContext,
    onRequestStart,
  });
  const workflowRunItems = resolveQuickActionCommands(
    createWorkflowRunCommands(workflows.workflows),
    { startContext, onRunWorkflow: workflows.onRunWorkflow },
  );

  const navigationItems = resolveQuickActionCommands(NAVIGATION_COMMANDS, {
    parentPath: folder?.parent ?? null,
    atHome: Boolean(folder && folderFound && folderPathsEqual(folder.path, folder.home)),
    onGoHome,
    onNavigate,
    starredView,
    onOpenStarred,
  });

  const appItems = resolveQuickActionCommands(APP_COMMANDS, app);
  const manageWorkflows = commandToQuickActionItem(MANAGE_WORKFLOWS_COMMAND, workflows);

  const commandItems: QuickActionItem[] = folder
    ? [
        ...navigationItems,
        ...resolveQuickActionCommands(FOLDER_COMMANDS, {
          folderFound,
          isFavorite,
          onCreateFolder,
          onRenameFolder,
          onDeleteFolder,
          onToggleFavorite,
          onRefresh,
        }),
        ...resolveQuickActionCommands([OPEN_VIDEO_EDITOR_COMMAND], {
          folderFound,
          onOpenVideoEditor,
        }),
        ...resolveQuickActionCommands([NEW_STUDIO_PROJECT_COMMAND], {
          folderFound,
          onNewStudioProject,
        }),
        ...resolveQuickActionCommands(REVIEW_COMMANDS, review),
        ...resolveQuickActionCommands(SETTLE_ALL_CANDIDATES_COMMANDS, {
          ...settleAllCandidates,
          hasFolder: folderFound,
        }),
        ...resolveQuickActionCommands(SIDECAR_SWEEP_COMMANDS, {
          ...sidecarSweep,
          hasFolder: folderFound,
        }),
        ...resolveQuickActionCommands(SELECTION_COMMANDS, {
          ...selection,
          hasFolder: folderFound,
        }),
        ...(folderFound
          ? resolveQuickActionCommands(CAPTION_INSTRUCTION_COMMANDS, {
              onEditSysprompt,
              onEditCaptionRules,
            })
          : []),
        ...(manageWorkflows ? [manageWorkflows] : []),
        ...resolveQuickActionCommands(FOLDER_PATH_COMMANDS, {
          folderPath: folder.path,
          folderFound,
          onCopyPath,
          onRevealInExplorer,
        }),
        ...appItems,
      ]
    : [
        ...navigationItems,
        ...(starredView
          ? resolveQuickActionCommands(SELECTION_COMMANDS, { ...selection, hasFolder: true })
          : []),
        ...appItems,
      ];

  return orderQuickActionItems([
    ...runJobItems,
    ...workflowRunItems,
    ...commandItems,
    ...resolveQuickActionCommands(createSubfolderCommands(subfolders), navCtx),
    ...resolveQuickActionCommands(createFavoriteCommands(favorites), navCtx),
    ...resolveQuickActionCommands(
      createRecentFolderCommands(recentFolderPaths, folder?.path, favoritePaths),
      navCtx,
    ),
    ...resolveQuickActionCommands(createJobNavigationCommands(jobs, externalJobs), navCtx),
    ...resolveQuickActionCommands(FILTER_COMMANDS, { ...filters, hasFolder: hasGallery }),
    ...resolveQuickActionCommands(VIEW_COMMANDS, view),
    ...resolveQuickActionCommands(SETTINGS_PAGE_COMMANDS, { onOpenPage: onOpenSettingsPage }),
  ]);
}
