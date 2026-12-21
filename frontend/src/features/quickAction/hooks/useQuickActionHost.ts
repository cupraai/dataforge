import { useCallback, useEffect, useMemo, useState } from "react";
import type { AutomationActions } from "@/features/automation/lib/automationActions";
import {
  useFolderFavorites,
  useToggleFolderFavorite,
} from "@/features/folder/hooks/useFolderFavorites";
import { useHiddenFolders } from "@/features/folder/hooks/useHiddenFolders";
import { folderPathsEqual } from "@/features/folder/lib/folderPath";
import { visibleFolders } from "@/features/folder/lib/hiddenFolders";
import type { SettleAllCandidatesActions } from "@/features/gallery/hooks/useSettleAllCandidates";
import type { GallerySelectionActions } from "@/features/gallery/hooks/useGallerySelectionActions";
import type { SidecarSweepActions } from "@/features/gallery/hooks/useSidecarSweep";
import { readRecentFolderPaths } from "@/features/folder/lib/folderPreferences";
import { fetchFolderRoots, openFolderInExplorer } from "@/features/folder/api/folders";
import { useJobsActions } from "@/features/jobs/context/jobsActions";
import { formatApiError } from "@/shared/api/http";
import { useNotify, useUndoLast } from "@/shared/notifications/notifications";
import { useUiSettings, useUpdateUiSettings } from "@/shared/preferences/uiPreferences";
import { resolveTheme, setThemePreference, useThemePreference } from "@/shared/theme/theme";
import type { SortOption } from "@/features/gallery/lib/query";
import type { SettingsPageTarget } from "@/features/settings/lib/settingsSections";
import type { FolderResponse, GalleryDisplayMode } from "@/shared/types";
import {
  buildCommandItems,
  buildFavoriteItems,
  buildJobItems,
  buildRecentFolderItems,
  buildFilterItems,
  buildRunJobItems,
  buildSettingsPageItems,
  buildSubfolderItems,
  buildViewCommandItems,
  folderPathFromQuickActionId,
  folderQuickAction,
} from "../lib/buildQuickActionItems";
import type { FilterCommandOptions } from "../lib/buildQuickActionItems";
import { readRecentActionIds } from "../lib/quickActionHistory";
import { orderQuickActionItems, resolveRecentActions } from "../lib/quickActionResults";
import type { QuickActionItem, QuickActionSection } from "../types";
import { useCommandShortcuts } from "./useCommandShortcuts";
import { useQuickAction } from "./useQuickAction";

const TOP_UP_SECTIONS = new Set<QuickActionSection>(["subfolders", "recentFolders", "favorites"]);
const EMPTY_QUICK_ACTIONS: QuickActionItem[] = [];

interface UseQuickActionHostOptions {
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
  panel: AutomationActions;
  selection: GallerySelectionActions;
  selectedCount: number;
  selectionMode: boolean;
  selectionStarred?: boolean;
  onStarSelection?: (starred: boolean) => void;
  visibleCount: number;
  onSelectAll: () => void;
  onInvertSelection: () => void;
  sidecarSweep: SidecarSweepActions;
  settleAllCandidates: SettleAllCandidatesActions;
  filters: Omit<FilterCommandOptions, "hasFolder">;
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

export function useQuickActionHost({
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
}: UseQuickActionHostOptions) {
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

  const subfolderItems = useMemo(
    () =>
      open
        ? buildSubfolderItems(visibleFolders(folder?.subfolders ?? [], hideHidden), goTo)
        : EMPTY_QUICK_ACTIONS,
    [folder?.subfolders, goTo, hideHidden, open],
  );

  const recentFolderItems = useMemo(
    () =>
      open
        ? buildRecentFolderItems(recentFolderPaths, folder?.path, favoritePaths, goTo)
        : EMPTY_QUICK_ACTIONS,
    [favoritePaths, folder?.path, goTo, open, recentFolderPaths],
  );

  const commandItems = useMemo(
    () =>
      buildCommandItems({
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
        onRefresh: () => void refreshFolder(),
        onCopyPath: copyFolderPath,
        onRevealInExplorer: revealInExplorer,
        onEditSysprompt: panel.onEditSysprompt,
        onEditCaptionRules,
        onOpenVideoEditor,
        workflows: {
          workflows: panel.workflows.workflows,
          onEditWorkflows: panel.workflows.onEditWorkflows,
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
        app: {
          theme: resolveTheme(themePreference),
          themePreference,
          onOpenSettings,
          onOpenShortcuts,
          onSetTheme: setThemePreference,
          hideHiddenFolders: hideHidden,
          onToggleHiddenFolders: toggleHidden,
          onUndoLast: () => {
            undoLast();
          },
        },
      }),
    [
      copyFolderPath,
      folder,
      folderNotFound,
      goHome,
      goTo,
      hideHidden,
      isFavorite,
      onCreateFolder,
      onDeleteFolder,
      onEditCaptionRules,
      onInvertSelection,
      onOpenSettings,
      onOpenShortcuts,
      onOpenStarred,
      onOpenVideoEditor,
      onRenameFolder,
      onSelectAll,
      onStarSelection,
      panel.candidateCount,
      panel.duplicateGroupCount,
      panel.issueCount,
      panel.qualityCount,
      panel.reviewScope,
      panel.onEditSysprompt,
      panel.onResolveDuplicates,
      panel.onResolveIssues,
      panel.onReviewCandidates,
      panel.onReviewQuality,
      panel.workflows.onEditWorkflows,
      panel.workflows.workflows,
      refreshFolder,
      revealInExplorer,
      selectedCount,
      selection,
      selectionMode,
      selectionStarred,
      settleAllCandidates,
      sidecarSweep,
      starredView,
      themePreference,
      toggleFavorite,
      toggleHidden,
      undoLast,
      visibleCount,
    ],
  );

  useCommandShortcuts(commandItems);

  const hasGallery = (Boolean(folder) && !folderNotFound) || starredView;
  const viewItems = useMemo(
    () =>
      open
        ? buildViewCommandItems({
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
          })
        : EMPTY_QUICK_ACTIONS,
    [
      galleryCards,
      displayMode,
      hasGallery,
      onDisplayModeChange,
      onShowStats,
      onSortChange,
      onToggleSidebar,
      open,
      panel.onShowJobs,
      sort,
      updateUiSettings,
    ],
  );
  const settingsPageItems = useMemo(
    () => (open ? buildSettingsPageItems(onOpenSettingsPage) : EMPTY_QUICK_ACTIONS),
    [onOpenSettingsPage, open],
  );

  const items = useMemo<QuickActionItem[]>(
    () =>
      open
        ? orderQuickActionItems({
            subfolders: subfolderItems,
            recentFolders: recentFolderItems,
            favorites: buildFavoriteItems(favorites, goTo),
            jobs: buildJobItems(getJobs(), getExternalJobs(), goTo),
            run: buildRunJobItems({
              startContext: {
                ...panel.startContext,
                hasFolder: panel.startContext.hasFolder && !folderNotFound,
              },
              onRequestStart: panel.onRequestStart,
              workflows: panel.workflows.workflows,
              onRunWorkflow: panel.workflows.onRunWorkflow,
            }),
            commands: [...commandItems, ...viewItems, ...settingsPageItems],
            filters: buildFilterItems({ ...filters, hasFolder: hasGallery }),
          })
        : EMPTY_QUICK_ACTIONS,
    [
      commandItems,
      favorites,
      filters,
      folderNotFound,
      getExternalJobs,
      getJobs,
      goTo,
      hasGallery,
      open,
      panel.startContext,
      panel.onRequestStart,
      panel.workflows,
      recentFolderItems,
      settingsPageItems,
      subfolderItems,
      viewItems,
    ],
  );

  const recentItems = useMemo(
    () =>
      open
        ? resolveRecentActions(
            recentActionIds,
            items,
            (id) => {
              const path = folderPathFromQuickActionId(id);
              return path ? folderQuickAction(path, "recentFolders", goTo) : null;
            },
            items.filter((item) => TOP_UP_SECTIONS.has(item.section)),
          )
        : EMPTY_QUICK_ACTIONS,
    [goTo, items, open, recentActionIds],
  );

  return {
    open,
    close,
    show,
    items,
    recentItems,
    searchGallery: hasGallery ? onSearchGallery : undefined,
    navigateFolder: goTo,
  };
}

export type QuickActionOverlayState = ReturnType<typeof useQuickActionHost>;
