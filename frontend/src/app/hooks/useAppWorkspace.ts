import { splitModels } from "@/features/gallery/lib/models";
import { useCallback, useInsertionEffect, useMemo, useRef } from "react";
import { useAutomationHost } from "@/features/automation/hooks/useAutomationHost";
import {
  useComfyPresetsAvailable,
  useLiveComfyPresets,
} from "@/features/automation/hooks/useComfyPresets";
import { useFolderAutomation } from "@/features/automation/hooks/useFolderAutomation";
import { useCreateFolderDialog } from "@/features/folder/hooks/useCreateFolderDialog";
import { useDeleteFolderDialog } from "@/features/folder/hooks/useDeleteFolderDialog";
import { useFolderChangeDetection } from "@/features/folder/hooks/useFolderChangeDetection";
import { useFolderFileDrop } from "@/features/folder/hooks/useFolderFileDrop";
import { useFolderNavigation } from "@/features/folder/hooks/useFolderNavigation";
import { useFolderScrollPosition } from "@/features/folder/hooks/useFolderScrollPosition";
import { useHiddenFolders } from "@/features/folder/hooks/useHiddenFolders";
import { visibleFolders } from "@/features/folder/lib/hiddenFolders";
import { useRenameFolderDialog } from "@/features/folder/hooks/useRenameFolderDialog";
import { useSubfolderStats } from "@/features/folder/hooks/useSubfolderStats";
import { folderLeafName } from "@/features/folder/lib/folderPath";
import { useGallerySelection } from "@/features/gallery/hooks/useGallerySelection";
import { useGallerySelectionActions } from "@/features/gallery/hooks/useGallerySelectionActions";
import { useGallerySession } from "@/features/gallery/hooks/useGallerySession";
import { useDuplicateResolverOverlay } from "@/features/gallery/hooks/useDuplicateResolverOverlay";
import { useCandidateReviewOverlay } from "@/features/gallery/hooks/useCandidateReviewOverlay";
import { useSidecarSweep } from "@/features/gallery/hooks/useSidecarSweep";
import { useSettleAllCandidates } from "@/features/gallery/hooks/useSettleAllCandidates";
import {
  countDuplicateGroups,
  countDuplicates,
  isDuplicateItem,
} from "@/features/gallery/lib/duplicates";
import { countQualityFindings, hasQualityFindings } from "@/features/gallery/lib/quality";
import { useQualityReviewOverlay } from "@/features/gallery/hooks/useQualityReviewOverlay";
import { jobEligibleItems } from "@/features/gallery/lib/itemKind";
import { countCandidates, isCandidateItem } from "@/features/gallery/lib/candidateReview";
import { countResolvableIssues } from "@/features/gallery/lib/issues";
import { useQuickActionHost } from "@/features/quickAction/hooks/useQuickActionHost";
import { filterSubfoldersBySearch, searchRegexError } from "@/features/gallery/lib/query";
import { useRegexSearch } from "@/features/gallery/hooks/useRegexSearch";
import { reviewScopeFor } from "@/features/gallery/lib/reviewScope";
import { useDocumentTitle } from "@/shared/hooks/useDocumentTitle";
import { useOpenState } from "@/shared/hooks/useOpenState";
import { useGlobalShortcut } from "@/shared/hooks/useGlobalShortcut";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import { pathBaseName } from "@/features/gallery/lib/mediaActionMessages";
import { useNotify, useUndoLast } from "@/shared/notifications/notifications";
import type { GalleryItem, JobType } from "@/shared/types";
import { useWorkspaceTransitions } from "@/app/hooks/useWorkspaceTransitions";

export function useAppWorkspace() {
  const { transitionRef, requestTransition } = useWorkspaceTransitions();
  const mainRef = useRef<HTMLElement>(null);
  const selection = useGallerySelection();
  const comfyPresets = useComfyPresetsAvailable();
  useLiveComfyPresets();

  const {
    folder,
    loading,
    refreshing,
    error,
    navigateTo: navigateToBase,
    setFolder,
    reloadFolder: refreshFolder,
    refreshFolderAndCounts,
    scrollIntent,
  } = useFolderNavigation(selection.clearSelection, requestTransition);

  const navigateTo = useCallback(
    (path?: string) => requestTransition(() => navigateToBase(path)),
    [navigateToBase, requestTransition],
  );
  /** Turns the open editor's entry into this folder's, for the editor to reopen over it. */
  const showFolderUnderEditor = useCallback(
    (path: string) => navigateToBase(path, "swap"),
    [navigateToBase],
  );

  const folderNotFound = error?.kind === "folder-not-found";

  useFolderScrollPosition({
    intent: scrollIntent,
    folderPath: folder?.path,
    loading,
    hasError: Boolean(error),
  });
  const folderLabel =
    folder?.breadcrumbs[folder.breadcrumbs.length - 1]?.name ?? folder?.path ?? "this folder";

  const folderAutomation = useFolderAutomation(folder?.path, refreshFolder);

  // Kept running while the folder is missing, so it recovers when a drive or folder comes back.
  const { syncBaseline } = useFolderChangeDetection(folder?.path);

  const createFolder = useCreateFolderDialog({
    parentFolder: folder?.path,
    parentLabel: folderLabel,
    enabled: Boolean(folder?.path) && !folderNotFound,
    onCreated: async (path) => {
      await navigateTo(path);
      await syncBaseline();
    },
  });

  const fileDrop = useFolderFileDrop({
    folderPath: folder?.path,
    folderLabel,
    enabled: Boolean(folder) && !folderNotFound && !loading,
    onImported: refreshFolder,
  });

  const allSubfolders = useMemo(() => folder?.subfolders ?? [], [folder?.subfolders]);
  const { hideHidden } = useHiddenFolders();
  const subfolders = useMemo(
    () => visibleFolders(allSubfolders, hideHidden),
    [allSubfolders, hideHidden],
  );
  // Model files leave the media grid, its filters, stats and jobs for a section of their own.
  const { media: items, models } = useMemo(() => splitModels(folder?.items ?? []), [folder?.items]);

  useSubfolderStats(folder?.path, folder?.fingerprint, allSubfolders, !folderNotFound);

  // The backend still refuses a folder holding files the gallery does not list.
  const folderIsEmpty =
    Boolean(folder?.parent) &&
    !folderNotFound &&
    !loading &&
    items.length === 0 &&
    models.length === 0 &&
    allSubfolders.length === 0;

  const deleteFolder = useDeleteFolderDialog({
    folderPath: folder?.path,
    folderLabel,
    enabled: folderIsEmpty,
    onDeleted: navigateTo,
  });

  const renameFolder = useRenameFolderDialog({
    folderPath: folder?.path,
    folderName: folder ? folderLeafName(folder.path) : "",
    enabled: folderIsEmpty,
    onRenamed: navigateTo,
  });

  useDocumentTitle(folder?.path, folder?.breadcrumbs ?? []);

  const gallery = useGallerySession({
    selection,
    items,
    models,
    folderPath: folder?.path,
    setFolder,
    refreshFolder,
    syncBaseline,
    requestTransition,
  });

  const { searchQuery, searchRegex, searchNames } = gallery.query;
  const subfolderNames = useMemo(() => subfolders.map((subfolder) => subfolder.name), [subfolders]);
  const trimmedSearch = searchQuery.trim();
  const subfolderRegex = useRegexSearch(
    searchRegex && searchNames && trimmedSearch && !searchRegexError(trimmedSearch)
      ? trimmedSearch
      : null,
    subfolderNames,
  );
  const subfolderMatches = subfolderRegex.status === "idle" ? null : subfolderRegex.matches;

  // Caption-only search cannot match folders; leave the subfolder list unfiltered.
  const filteredSubfolders = useMemo(
    () =>
      searchNames
        ? filterSubfoldersBySearch(subfolders, searchQuery, searchRegex, subfolderMatches)
        : subfolders,
    [subfolders, searchQuery, searchRegex, searchNames, subfolderMatches],
  );

  const selectionActions = useGallerySelectionActions({
    currentFolder: folder?.path,
    visibleSelectedPaths: gallery.visibleSelectedPaths,
    visibleSelectedCount: gallery.visibleSelectedCount,
    onDeleted: gallery.onGalleryItemsDeleted,
    onMoved: gallery.onGalleryItemsMoved,
    onCopied: gallery.onGalleryItemsCopied,
  });

  const duplicateFileCount = useMemo(() => countDuplicates(items), [items]);
  const qualityFileCount = useMemo(() => countQualityFindings(items), [items]);
  const emptyCaptionCount = useMemo(
    () => items.filter((item) => item.caption_status === "empty").length,
    [items],
  );
  const sidecarSweep = useSidecarSweep({
    folderPath: folder?.path,
    folderLabel,
    issueCount: gallery.issueCount,
    duplicateCount: duplicateFileCount,
    qualityCount: qualityFileCount,
    emptyCaptionCount,
    onSwept: refreshFolder,
  });

  const statsDialog = useOpenState();
  const settings = useOpenState();
  useGlobalShortcut(SHORTCUTS.settings, settings.show, { inEditable: true });
  const notify = useNotify();

  // A job's file may be gone or filtered out by now; say so instead of opening nothing.
  const { openGalleryItem } = gallery;
  const openJobResultItem = useCallback(
    (path: string) => {
      const outcome = openGalleryItem(path);
      if (outcome !== "opened") {
        const name = pathBaseName(path);
        notify({
          variant: "warning",
          message:
            outcome === "missing"
              ? `${name} is no longer in this folder.`
              : `${name} is hidden by the current filters or search.`,
        });
      }
      return outcome;
    },
    [notify, openGalleryItem],
  );
  const shortcuts = useOpenState();
  useGlobalShortcut(SHORTCUTS.shortcuts, shortcuts.show);
  // Dialogs and editors hold the scroll lock, so their own Ctrl+Z wins.
  const undoLast = useUndoLast();
  useGlobalShortcut(SHORTCUTS.undoLast, () => undoLast());

  // Refresh on close: per-deletion reloads race the watcher's push against the frozen queue.
  const duplicateResolverOverlay = useDuplicateResolverOverlay(
    refreshFolder,
    gallery.openGalleryItem,
  );
  const selectedPaths =
    selection.selectionMode && gallery.visibleSelectedCount > 0
      ? gallery.visibleSelectedPaths
      : null;
  // Review follows the job rule: the selection, else what search and filters show, else all.
  const { filteredItems, hasActiveSearch, hasActiveFilters } = gallery.query;
  const narrowed = hasActiveSearch || hasActiveFilters;
  const reviewScope = reviewScopeFor(
    selectedPaths?.size ?? 0,
    narrowed,
    filteredItems.length,
    items.length,
  );
  const reviewPaths = useMemo(
    () => selectedPaths ?? (narrowed ? new Set(filteredItems.map((item) => item.path)) : null),
    [filteredItems, narrowed, selectedPaths],
  );
  const reviewItems = useMemo(
    () => (reviewPaths ? items.filter((item) => reviewPaths.has(item.path)) : items),
    [items, reviewPaths],
  );
  const reviewIssueCount = useMemo(() => countResolvableIssues(reviewItems), [reviewItems]);
  const duplicateGroupCount = useMemo(() => countDuplicateGroups(reviewItems), [reviewItems]);
  const reviewQualityCount = useMemo(() => countQualityFindings(reviewItems), [reviewItems]);
  const candidateCount = useMemo(() => countCandidates(reviewItems), [reviewItems]);
  const candidateSourcePaths = useMemo(
    () => items.filter(isCandidateItem).map((item) => item.path),
    [items],
  );

  const candidateReviewOverlay = useCandidateReviewOverlay(refreshFolder, gallery.openGalleryItem);
  const { openCandidateReview } = candidateReviewOverlay;
  const { closeGalleryItem } = gallery;
  const folderPath = folder?.path;

  const reviewGalleryItemCandidate = useCallback(
    (item: GalleryItem) => {
      if (!folderPath || !isCandidateItem(item)) return;
      void openCandidateReview(folderPath, items, { path: item.path, onOpen: closeGalleryItem });
    },
    [closeGalleryItem, folderPath, items, openCandidateReview],
  );

  const candidateReview = { ...candidateReviewOverlay, reviewGalleryItemCandidate };

  const { openDuplicateResolver } = duplicateResolverOverlay;
  const resolveGalleryItemDuplicate = useCallback(
    (item: GalleryItem) => {
      if (!folderPath || !isDuplicateItem(item)) return;
      void openDuplicateResolver(folderPath, { path: item.path, onOpen: closeGalleryItem });
    },
    [closeGalleryItem, folderPath, openDuplicateResolver],
  );
  const duplicateResolver = { ...duplicateResolverOverlay, resolveGalleryItemDuplicate };

  const qualityReviewOverlay = useQualityReviewOverlay({
    onItemsRemoved: gallery.onGalleryItemsDeleted,
    refresh: refreshFolder,
    onReturnToItem: gallery.openGalleryItem,
  });
  const { openQualityReview } = qualityReviewOverlay;
  const reviewGalleryItemQuality = useCallback(
    (item: GalleryItem) => {
      if (!hasQualityFindings(item)) return;
      closeGalleryItem();
      openQualityReview([item], item.path);
    },
    [closeGalleryItem, openQualityReview],
  );
  const qualityReview = { ...qualityReviewOverlay, reviewGalleryItemQuality };
  const settleAllCandidates = useSettleAllCandidates({
    folderLabel,
    folderItemCount: items.length,
    candidatePaths: candidateSourcePaths,
    selectedPaths,
    onSettled: refreshFolder,
  });

  // Set from useAutomationHost's return below, which in turn needs these handlers.
  const requestJobStartRef = useRef<
    (jobType: JobType, paths?: string[], kind?: "selected" | "visible") => void
  >(() => {});

  const retryFailedFiles = useCallback(
    (jobType: JobType, paths: string[]) => {
      gallery.selectOnlyPaths(paths);
      requestJobStartRef.current(jobType, paths, "selected");
    },
    [gallery],
  );

  const jobItems = useMemo(() => jobEligibleItems(items), [items]);
  const automation = useAutomationHost({
    folder: folder?.path,
    breadcrumbs: folder?.breadcrumbs ?? [],
    items: jobItems,
    syspromptApplies: folder?.sysprompt_applies ?? false,
    hasCaptionBackup: folder?.has_caption_backup ?? false,
    comfyEditPresetsAvailable: comfyPresets.edit,
    comfyRunPresetsAvailable: comfyPresets.run,
    comfyShowcasePresetsAvailable: comfyPresets.showcase,
    getJobPaths: gallery.getJobPaths,
    jobScopeKind: gallery.jobScopeKind,
    requestTransition,
    automation: folderAutomation,
    onEditSysprompt: gallery.openSysPrompt,
    reviewScope,
    issueCount: reviewIssueCount,
    onResolveIssues:
      reviewIssueCount > 0
        ? () =>
            void requestTransition(() => {
              gallery.closeGalleryItem();
              gallery.issueResolver.openIssueResolver(reviewItems);
            })
        : undefined,
    duplicateGroupCount,
    onResolveDuplicates:
      duplicateGroupCount > 0 && folder?.path
        ? () =>
            void requestTransition(async () => {
              gallery.closeGalleryItem();
              await duplicateResolver.openDuplicateResolver(
                folder.path,
                undefined,
                reviewPaths ?? undefined,
              );
            })
        : undefined,
    qualityCount: reviewQualityCount,
    onReviewQuality:
      reviewQualityCount > 0
        ? () =>
            void requestTransition(() => {
              gallery.closeGalleryItem();
              openQualityReview(reviewItems);
            })
        : undefined,
    candidateCount,
    onReviewCandidates:
      candidateCount > 0 && folder?.path
        ? () =>
            void requestTransition(async () => {
              gallery.closeGalleryItem();
              await candidateReview.openCandidateReview(
                folder.path,
                items,
                undefined,
                reviewPaths ?? undefined,
              );
            })
        : undefined,
    onOpenItem: openJobResultItem,
    onRetryFailed: retryFailedFiles,
  });

  const { requestStart } = automation;
  useInsertionEffect(() => {
    requestJobStartRef.current = requestStart;
  });

  // Memoized: an inline bag would change identity every render and defeat the palette's memo.
  const quickActionFilters = useMemo(
    () => ({
      hasActiveFilters: gallery.query.hasActiveFilters,
      mediaType: gallery.query.mediaTypeFilter,
      caption: gallery.query.filter,
      file: gallery.query.fileFilter,
      counts: {
        mediaType: gallery.query.mediaTypeFilterCounts,
        caption: gallery.query.filterCounts,
        file: gallery.query.fileFilterCounts,
      },
      onSelectMediaType: gallery.query.setMediaTypeFilter,
      onSelectCaption: gallery.query.setFilter,
      onSelectFile: gallery.query.setFileFilter,
      onReset: gallery.query.resetFilters,
    }),
    [
      gallery.query.fileFilter,
      gallery.query.fileFilterCounts,
      gallery.query.filter,
      gallery.query.filterCounts,
      gallery.query.hasActiveFilters,
      gallery.query.mediaTypeFilter,
      gallery.query.mediaTypeFilterCounts,
      gallery.query.resetFilters,
      gallery.query.setFileFilter,
      gallery.query.setFilter,
      gallery.query.setMediaTypeFilter,
    ],
  );

  const quickAction = useQuickActionHost({
    folder,
    folderNotFound,
    navigateTo,
    refreshFolder: refreshFolderAndCounts,
    onCreateFolder: createFolder.openDialog,
    onRenameFolder: renameFolder.openDialog,
    onDeleteFolder: deleteFolder.openDialog,
    panel: automation.actions,
    selection: selectionActions,
    selectedCount: gallery.visibleSelectedCount,
    selectionMode: selection.selectionMode,
    visibleCount: gallery.query.filteredItems.length,
    onSelectAll: gallery.handleSelectAllPaths,
    onInvertSelection: gallery.handleInvertSelection,
    sidecarSweep,
    settleAllCandidates,
    filters: quickActionFilters,
    onOpenSettings: settings.show,
    onOpenShortcuts: shortcuts.show,
  });

  return {
    mainRef,
    transitionRef,
    requestTransition,
    folder,
    showFolderUnderEditor,
    loading,
    refreshing,
    error,
    folderNotFound,
    subfolders,
    filteredSubfolders,
    items,
    navigateTo,
    createFolder,
    renameFolder,
    deleteFolder,
    fileDrop,
    gallery,
    selectionActions,
    sidecarSweep,
    settleAllCandidates,
    automation,
    quickAction,
    statsDialog,
    settings,
    shortcuts,
    duplicateResolver,
    qualityReview,
    candidateReview,
  };
}
