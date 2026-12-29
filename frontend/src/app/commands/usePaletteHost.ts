import { useCallback, useEffect, useMemo, useState } from "react";
import { buildGlobalCommandItems, buildPaletteItems } from "@/app/commands/buildPaletteCommands";
import { fetchFolderRoots, openFolderInExplorer } from "@/entities/folder/api/folders";
import { readRecentFolderPaths } from "@/entities/folder/folderPreferences";
import { visibleFolders } from "@/entities/folder/hiddenFolders";
import type { SortOption } from "@/entities/folder/query";
import { useFolderFavorites, useToggleFolderFavorite } from "@/entities/folder/useFolderFavorites";
import { useHiddenFolders } from "@/entities/folder/useHiddenFolders";
import { useViewerStore } from "@/entities/navigation/viewerStore";
import type { AutomationActions } from "@/entities/operation/automationActions";
import { useJobsActions } from "@/entities/operation/jobsActions";
import { readRecentActionIds } from "@/entities/preferences/quickActionHistory";
import type { SettingsPageTarget } from "@/entities/preferences/settingsPage";
import { resolveTheme, setThemePreference, useThemePreference } from "@/entities/preferences/theme";
import { useUiSettings, useUpdateUiSettings } from "@/entities/preferences/uiPreferences";
import {
  commandToQuickActionItem,
  createFolderCommand,
} from "@/features/command-palette/navigationCommands";
import { QuickActionDialog } from "@/features/command-palette/QuickActionDialog";
import { resolveRecentActions } from "@/features/command-palette/quickActionResults";
import type { QuickActionItem } from "@/features/command-palette/types";
import { useQuickAction } from "@/features/command-palette/useQuickAction";
import type { FilterCommandContext } from "@/features/gallery/galleryCommands";
import type { GallerySelectionBatchActions } from "@/features/gallery/GallerySelectionControls";
import type { SettleAllCandidatesActions } from "@/features/review/useSettleAllCandidates";
import type { SidecarSweepActions } from "@/features/review/useSidecarSweep";
import { formatApiError } from "@/shared/api/http";
import { folderPathFromQuickActionId } from "@/shared/commands/commandIds";
import { useCommandShortcuts } from "@/shared/commands/useCommandShortcuts";
import { folderPathsEqual } from "@/shared/lib/folderPath";
import { useNotify, useUndoLast } from "@/shared/notifications/notifications";
import { useOverlaySlot } from "@/shared/overlays/useOverlaySlot";
import type { FolderResponse, GalleryDisplayMode } from "@/shared/types";

const EMPTY_QUICK_ACTIONS: QuickActionItem[] = [];

// Inline Quick Media Editors run in workspaceFocusView without scroll lock, so they own Ctrl+Z.
function isInlineMediaEditorActive(): boolean {
  return (
    useViewerStore.getState().editExpanded ||
    document.querySelector(".gallery-item-dialog--editor") !== null
  );
}

export interface UsePaletteHostOptions {
  folder: FolderResponse | null;
  folderNotFound: boolean;
  /** The Starred gallery is open: no folder, but its files can still be filtered. */
  starredView?: boolean;
  navigateTo: (path?: string) => void | Promise<void>;
  onOpenStarred?: () => void;
  refreshFolder: () => void | Promise<void>;
  onCreateFolder: () => void;
  /** Set only while the open folder is empty. */
  onRenameFolder?: () => void;
  onDeleteFolder?: () => void;
  onEditCaptionRules?: () => void;
  onOpenVideoEditor?: () => void;
  onNewStudioProject?: () => void;
  panel: AutomationActions;
  selection: GallerySelectionBatchActions;
  selectedCount: number;
  selectionMode: boolean;
  selectionStarred?: boolean;
  onStarSelection?: (starred: boolean) => void;
  visibleCount: number;
  onSelectAll: () => void;
  onInvertSelection: () => void;
  sidecarSweep: SidecarSweepActions;
  settleAllCandidates: SettleAllCandidatesActions;
  filters: Omit<FilterCommandContext, "hasFolder">;
  onOpenSettings: () => void;
  onOpenSettingsPage: (target: SettingsPageTarget) => void;
  onOpenShortcuts: () => void;
  displayMode: GalleryDisplayMode;
  onDisplayModeChange: (mode: GalleryDisplayMode) => void;
  sort: SortOption;
  onSortChange: (sort: SortOption) => void;
  onToggleSidebar: () => void;
  onShowStats: () => void;
  onSearchGallery: (query: string) => void;
}

export function usePaletteHost({
  folder,
  folderNotFound,
  starredView = false,
  navigateTo,
  onOpenStarred,
  refreshFolder,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onEditCaptionRules,
  onOpenVideoEditor,
  onNewStudioProject,
  panel,
  selection,
  selectedCount,
  selectionMode,
  selectionStarred,
  onStarSelection,
  visibleCount,
  onSelectAll,
  onInvertSelection,
  sidecarSweep,
  settleAllCandidates,
  filters,
  onOpenSettings,
  onOpenSettingsPage,
  onOpenShortcuts,
  displayMode,
  onDisplayModeChange,
  sort,
  onSortChange,
  onToggleSidebar,
  onShowStats,
  onSearchGallery,
}: UsePaletteHostOptions): { show: () => void } {
  const { open, close, show } = useQuickAction();
  const { getJobs, getExternalJobs } = useJobsActions();
  const notify = useNotify();
  const undoLast = useUndoLast();
  const themePreference = useThemePreference();
  const { galleryCards } = useUiSettings();
  const updateUiSettings = useUpdateUiSettings();
  const { hideHidden, toggleHidden } = useHiddenFolders();

  // Re-read whenever the palette opens; the cached list shows meanwhile.
  const favorites = useFolderFavorites({ enabled: open }).data;
  const { mutate: mutateFavorite } = useToggleFolderFavorite();
  const [recentFolderPaths, setRecentFolderPaths] = useState<string[]>([]);
  const [recentActionIds, setRecentActionIds] = useState<string[]>([]);

  useEffect(() => {
    if (!open) return;

    // oxlint-disable-next-line react-hooks/set-state-in-effect -- reads storage on open
    setRecentFolderPaths(readRecentFolderPaths());
    setRecentActionIds(readRecentActionIds());
  }, [open]);

  const goTo = useCallback(
    (path: string) => {
      void navigateTo(path);
    },
    [navigateTo],
  );

  const copyFolderPath = useCallback(
    (path: string) => {
      void navigator.clipboard.writeText(path).then(
        () => notify({ variant: "success", message: "Folder path copied." }),
        () => notify({ variant: "danger", message: "Could not copy the folder path." }),
      );
    },
    [notify],
  );

  const goHome = useCallback(() => {
    if (folder && !folderNotFound) {
      goTo(folder.home);
      return;
    }

    void fetchFolderRoots()
      .then(({ home }) => navigateTo(home))
      .catch((error: unknown) => {
        notify({ variant: "danger", message: formatApiError(error) });
      });
  }, [folder, folderNotFound, goTo, navigateTo, notify]);

  const revealInExplorer = useCallback(
    (path: string) => {
      void openFolderInExplorer(path).catch((error: unknown) => {
        notify({ variant: "danger", message: formatApiError(error) });
      });
    },
    [notify],
  );

  const favoritePaths = useMemo(() => favorites.map((favorite) => favorite.path), [favorites]);
  const folderPath = folder?.path;
  const isFavorite = Boolean(
    folderPath && favoritePaths.some((path) => folderPathsEqual(path, folderPath)),
  );

  const toggleFavorite = useCallback(() => {
    if (!folderPath) return;
    mutateFavorite(
      { path: folderPath, isFavorite },
      { onError: (error) => notify({ variant: "danger", message: formatApiError(error) }) },
    );
  }, [folderPath, isFavorite, mutateFavorite, notify]);

  const handleRefresh = useCallback(() => {
    void refreshFolder();
  }, [refreshFolder]);

  const handleUndoLast = useCallback(() => {
    undoLast();
  }, [undoLast]);

  const appContext = useMemo(
    () => ({
      theme: resolveTheme(themePreference),
      themePreference,
      onOpenSettings,
      onOpenShortcuts,
      onSetTheme: setThemePreference,
      hideHiddenFolders: hideHidden,
      onToggleHiddenFolders: toggleHidden,
      onUndoLast: handleUndoLast,
    }),
    [handleUndoLast, hideHidden, onOpenSettings, onOpenShortcuts, themePreference, toggleHidden],
  );

  const globalCommandItems = useMemo(
    () =>
      buildGlobalCommandItems({
        folder,
        starredView,
        onOpenStarred,
        folderFound: !folderNotFound,
        onGoHome: goHome,
        onNavigate: goTo,
        isFavorite,
        onCreateFolder,
        onRenameFolder,
        onDeleteFolder,
        onToggleFavorite: toggleFavorite,
        onRefresh: handleRefresh,
        app: appContext,
        onToggleSidebar,
      }),
    [
      appContext,
      folder,
      folderNotFound,
      goHome,
      goTo,
      handleRefresh,
      isFavorite,
      onCreateFolder,
      onDeleteFolder,
      onOpenStarred,
      onRenameFolder,
      onToggleSidebar,
      starredView,
      toggleFavorite,
    ],
  );

  useCommandShortcuts(globalCommandItems, {
    ignoreEvent: (_event, command) =>
      command.shortcut === "undoLast" && isInlineMediaEditorActive(),
  });

  const hasGallery = (Boolean(folder) && !folderNotFound) || starredView;

  const items = useMemo<QuickActionItem[]>(
    () =>
      open
        ? buildPaletteItems({
            folder,
            starredView,
            onOpenStarred,
            folderFound: !folderNotFound,
            onGoHome: goHome,
            onNavigate: goTo,
            isFavorite,
            onCreateFolder,
            onRenameFolder,
            onDeleteFolder,
            onToggleFavorite: toggleFavorite,
            onRefresh: handleRefresh,
            onCopyPath: copyFolderPath,
            onRevealInExplorer: revealInExplorer,
            onEditSysprompt: panel.onEditSysprompt,
            onEditCaptionRules,
            onOpenVideoEditor,
            onNewStudioProject,
            startContext: panel.startContext,
            onRequestStart: panel.onRequestStart,
            workflows: {
              workflows: panel.workflows.workflows,
              onEditWorkflows: panel.workflows.onEditWorkflows,
              onRunWorkflow: panel.workflows.onRunWorkflow,
            },
            review: {
              scope: panel.reviewScope,
              issueCount: panel.issueCount ?? 0,
              onResolveIssues: panel.onResolveIssues,
              duplicateGroupCount: panel.duplicateGroupCount ?? 0,
              onResolveDuplicates: panel.onResolveDuplicates,
              qualityCount: panel.qualityCount ?? 0,
              onReviewQuality: panel.onReviewQuality,
              candidateCount: panel.candidateCount ?? 0,
              onReviewCandidates: panel.onReviewCandidates,
            },
            settleAllCandidates: {
              count: settleAllCandidates.count,
              fromSelection: settleAllCandidates.fromSelection,
              busy: settleAllCandidates.busy,
              onAccept: () => settleAllCandidates.openConfirm("accept"),
              onDelete: () => settleAllCandidates.openConfirm("delete"),
            },
            sidecarSweep: {
              counts: sidecarSweep.counts,
              busy: sidecarSweep.busy,
              onSweep: sidecarSweep.openSweep,
            },
            selection: {
              selectionMode,
              selectedCount,
              visibleCount,
              busy: selection.busy,
              onSelectAll,
              onInvertSelection,
              onMove: () => selection.startTransfer("move"),
              onCopy: () => selection.startTransfer("copy"),
              onDelete: selection.openDeleteConfirm,
              selectionStarred,
              onStarSelection,
            },
            app: appContext,
            subfolders: visibleFolders(folder?.subfolders ?? [], hideHidden),
            favorites,
            recentFolderPaths,
            jobs: getJobs(),
            externalJobs: getExternalJobs(),
            filters,
            view: {
              hasGallery,
              displayMode,
              onDisplayModeChange,
              sort,
              onSortChange,
              onToggleSidebar,
              onShowStats,
              onShowJobs: panel.onShowJobs,
              cardBadges: galleryCards.badges,
              onCardBadgesChange: (mode) =>
                updateUiSettings({ galleryCards: { ...galleryCards, badges: mode } }),
            },
            onOpenSettingsPage,
          })
        : EMPTY_QUICK_ACTIONS,
    [
      appContext,
      copyFolderPath,
      displayMode,
      favorites,
      filters,
      folder,
      folderNotFound,
      galleryCards,
      getExternalJobs,
      getJobs,
      goHome,
      goTo,
      handleRefresh,
      hasGallery,
      hideHidden,
      isFavorite,
      onCreateFolder,
      onDeleteFolder,
      onDisplayModeChange,
      onEditCaptionRules,
      onInvertSelection,
      onOpenSettingsPage,
      onOpenStarred,
      onOpenVideoEditor,
      onNewStudioProject,
      onRenameFolder,
      onSelectAll,
      onShowStats,
      onSortChange,
      onStarSelection,
      onToggleSidebar,
      open,
      panel.candidateCount,
      panel.duplicateGroupCount,
      panel.issueCount,
      panel.onEditSysprompt,
      panel.onRequestStart,
      panel.onResolveDuplicates,
      panel.onResolveIssues,
      panel.onReviewCandidates,
      panel.onReviewQuality,
      panel.onShowJobs,
      panel.qualityCount,
      panel.reviewScope,
      panel.startContext,
      panel.workflows.onEditWorkflows,
      panel.workflows.onRunWorkflow,
      panel.workflows.workflows,
      recentFolderPaths,
      revealInExplorer,
      selectedCount,
      selection,
      selectionMode,
      selectionStarred,
      settleAllCandidates,
      sidecarSweep,
      sort,
      starredView,
      toggleFavorite,
      updateUiSettings,
      visibleCount,
    ],
  );

  const recentItems = useMemo(
    () =>
      open
        ? resolveRecentActions(recentActionIds, items, (id) => {
            const path = folderPathFromQuickActionId(id);
            return path
              ? commandToQuickActionItem(createFolderCommand(path), { onNavigate: goTo })
              : null;
          })
        : EMPTY_QUICK_ACTIONS,
    [goTo, items, open, recentActionIds],
  );

  const overlayProps = useMemo(
    () =>
      open
        ? {
            items,
            recentItems,
            onSearchGallery: hasGallery ? onSearchGallery : undefined,
            onNavigateFolder: goTo,
          }
        : null,
    [goTo, hasGallery, items, onSearchGallery, open, recentItems],
  );
  useOverlaySlot(QuickActionDialog, overlayProps, {
    key: "quick-action",
    onDismiss: close,
  });

  return { show };
}
