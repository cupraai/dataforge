import { splitModels } from "@/features/gallery/lib/models";
import { useCallback, useInsertionEffect, useMemo, useRef, useState } from "react";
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
import type {
  FolderTab,
  FolderTabTarget,
  ReviewQueueId,
} from "@/features/folder/lib/folderHistory";
import type { InstructionKind } from "@/shared/api/folderInstructions";
import { useFolderScrollPosition } from "@/features/folder/hooks/useFolderScrollPosition";
import { useHiddenFolders } from "@/features/folder/hooks/useHiddenFolders";
import { visibleFolders } from "@/features/folder/lib/hiddenFolders";
import { useRenameFolderDialog } from "@/features/folder/hooks/useRenameFolderDialog";
import { useSubfolderStats } from "@/features/folder/hooks/useSubfolderStats";
import { folderLeafName, parentFolderPath } from "@/features/folder/lib/folderPath";
import type { ListingPatch } from "@/features/gallery/lib/folderItemPatch";
import { useStarActions } from "@/features/starred/hooks/useStarActions";
import { useStarredGallery } from "@/features/starred/hooks/useStarredGallery";
import { STARRED_VIEW_KEY } from "@/shared/constants";
import { useGallerySelection } from "@/features/gallery/hooks/useGallerySelection";
import { useGallerySelectionActions } from "@/features/gallery/hooks/useGallerySelectionActions";
import { useGallerySession } from "@/features/gallery/hooks/useGallerySession";
import { useSidecarSweep } from "@/features/gallery/hooks/useSidecarSweep";
import { useSettleAllCandidates } from "@/features/gallery/hooks/useSettleAllCandidates";
import {
  countDuplicateGroups,
  countDuplicates,
  isDuplicateItem,
} from "@/features/gallery/lib/duplicates";
import { countQualityFindings, hasQualityFindings } from "@/features/gallery/lib/quality";
import { countCandidates, isCandidateItem } from "@/features/gallery/lib/candidateReview";
import { countResolvableIssues, isResolvableIssueItem } from "@/features/gallery/lib/issues";
import { useQuickActionHost } from "@/features/quickAction/hooks/useQuickActionHost";
import { useSettingsDialogState } from "@/features/settings/hooks/useSettingsDialogState";
import {
  filterSubfoldersBySearch,
  searchRegexError,
  sortGalleryItems,
} from "@/features/gallery/lib/query";
import { useRegexSearch } from "@/features/gallery/hooks/useRegexSearch";
import { reviewScopeFor } from "@/features/gallery/lib/reviewScope";
import { useDocumentTitle } from "@/shared/hooks/useDocumentTitle";
import { useOpenState } from "@/shared/hooks/useOpenState";
import { useGlobalShortcut } from "@/shared/hooks/useGlobalShortcut";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import { pathBaseName } from "@/features/gallery/lib/mediaActionMessages";
import { useNotify, useUndoLast } from "@/shared/notifications/notifications";
import type { GalleryItem, Job, JobType } from "@/shared/types";
import { jobDialogSettings } from "@/features/jobs/lib/jobSettings";
import { useWorkspaceTransitions } from "@/app/hooks/useWorkspaceTransitions";

export function useAppWorkspace() {
  const { transitionRef, requestTransition } = useWorkspaceTransitions();
  const mainRef = useRef<HTMLElement>(null);
  const selection = useGallerySelection();
  const comfyPresets = useComfyPresetsAvailable();
  useLiveComfyPresets();

  const {
    view,
    tab,
    reviewQueue,
    instructionDoc,
    selectTab: selectTabBase,
    folder,
    loading: folderLoading,
    refreshing: folderRefreshing,
    error: folderError,
    navigateTo: navigateToBase,
    openStarred: openStarredBase,
    setFolder,
    reloadFolder,
    refreshFolderAndCounts,
    scrollIntent,
  } = useFolderNavigation(selection.clearSelection, requestTransition);

  // The Starred gallery lists files from every folder; folder-wide tools stand down there.
  const starredView = view === "starred";
  const starredGallery = useStarredGallery(starredView);
  const { patchListing: patchStarredListing, refresh: refreshStarred } = starredGallery;
  const loading = starredView ? starredGallery.loading : folderLoading;
  const refreshing = starredView ? starredGallery.refreshing : folderRefreshing;
  const error = starredView ? starredGallery.error : folderError;
  const refreshFolder = starredView ? refreshStarred : reloadFolder;

  const navigateTo = useCallback(
    (path?: string) => requestTransition(() => navigateToBase(path)),
    [navigateToBase, requestTransition],
  );
  const openFolderTab = useCallback(
    (path: string, target: FolderTabTarget) =>
      requestTransition(() => navigateToBase(path, "push", target)),
    [navigateToBase, requestTransition],
  );
  const openStarred = useCallback(
    () => requestTransition(() => openStarredBase()),
    [openStarredBase, requestTransition],
  );
  const selectTab = useCallback(
    (
      nextTab: FolderTab,
      options?: { queue?: ReviewQueueId; doc?: InstructionKind; replace?: boolean },
    ) => requestTransition(() => selectTabBase(nextTab, options)),
    [requestTransition, selectTabBase],
  );
  /** Turns the open editor's entry into this folder's, for the editor to reopen over it. */
  const showFolderUnderEditor = useCallback(
    (path: string) => navigateToBase(path, "swap"),
    [navigateToBase],
  );

  const folderNotFound = error?.kind === "folder-not-found";

  useFolderScrollPosition({
    intent: scrollIntent,
    folderPath: starredView ? STARRED_VIEW_KEY : folder?.path,
    loading,
    hasError: Boolean(error),
  });
  const folderLabel =
    folder?.breadcrumbs[folder.breadcrumbs.length - 1]?.name ?? folder?.path ?? "this folder";

  const folderAutomation = useFolderAutomation(folder?.path, refreshFolder);

  // Kept running while the folder is missing, so it recovers when a drive or folder comes back.
  const { syncBaseline: syncFolderBaseline } = useFolderChangeDetection(folder?.path);
  // A Starred change is confirmed by the next read of the listing, not a fingerprint.
  const syncBaseline = useCallback(async () => {
    if (!starredView) await syncFolderBaseline();
  }, [starredView, syncFolderBaseline]);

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
  const listedItems = starredView ? starredGallery.listing?.items : folder?.items;
  const { media: items, models } = useMemo(() => splitModels(listedItems ?? []), [listedItems]);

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

  useDocumentTitle(starredView ? "Starred" : folder ? folderLabel : undefined);

  const patchItems = useCallback(
    (patch: ListingPatch) => {
      if (starredView) patchStarredListing(patch);
      else setFolder((current) => current && patch(current));
    },
    [patchStarredListing, setFolder, starredView],
  );

  const gallery = useGallerySession({
    selection,
    items,
    models,
    folderPath: folder?.path,
    viewKey: starredView ? STARRED_VIEW_KEY : folder?.path,
    setFolder,
    patchItems,
    refreshFolder,
    syncBaseline,
    requestTransition,
  });

  const selectedItems = useMemo(
    () => gallery.query.filteredItems.filter((item) => gallery.visibleSelectedPaths.has(item.path)),
    [gallery.query.filteredItems, gallery.visibleSelectedPaths],
  );
  const stars = useStarActions({ starredView, selectedItems });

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

  // The sidebar owns its visibility state; it lends its toggle to Quick actions.
  const sidebarToggleRef = useRef<(() => void) | null>(null);
  const toggleSidebar = useCallback(() => sidebarToggleRef.current?.(), []);
  // AppContent owns the video editor route; it lends its opener to Quick actions.
  const openVideoEditorRef = useRef<(() => void) | null>(null);
  const openVideoEditor = useCallback(() => openVideoEditorRef.current?.(), []);
  const openSyspromptTab = useCallback(
    () => void selectTab("instructions", { doc: "sysprompt" }),
    [selectTab],
  );
  const openCaptionRulesTab = useCallback(
    () => void selectTab("instructions", { doc: "caption_rules" }),
    [selectTab],
  );
  const openStatisticsTab = useCallback(() => void selectTab("statistics"), [selectTab]);
  const settings = useSettingsDialogState();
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
  // One order everywhere: strips, queues and samples follow the gallery's sort.
  const { sort } = gallery.query;
  const orderedItems = useMemo(() => sortGalleryItems(items, sort), [items, sort]);
  const reviewItems = useMemo(
    () => (reviewPaths ? orderedItems.filter((item) => reviewPaths.has(item.path)) : orderedItems),
    [orderedItems, reviewPaths],
  );
  const reviewIssueCount = useMemo(() => countResolvableIssues(reviewItems), [reviewItems]);
  const duplicateGroupCount = useMemo(() => countDuplicateGroups(reviewItems), [reviewItems]);
  const reviewQualityCount = useMemo(() => countQualityFindings(reviewItems), [reviewItems]);
  const candidateCount = useMemo(() => countCandidates(reviewItems), [reviewItems]);
  const reviewCounts = useMemo(
    () => ({
      issues: reviewIssueCount,
      quality: reviewQualityCount,
      duplicates: duplicateGroupCount,
      candidates: candidateCount,
    }),
    [candidateCount, duplicateGroupCount, reviewIssueCount, reviewQualityCount],
  );
  const totalReviewCount =
    reviewIssueCount + reviewQualityCount + duplicateGroupCount + candidateCount;
  // What the whole folder has, while a selection, search or filter leaves some of it out.
  const folderReviewCount = useMemo(() => {
    if (!reviewPaths) return undefined;
    const all =
      countResolvableIssues(items) +
      countQualityFindings(items) +
      countDuplicateGroups(items) +
      countCandidates(items);
    return all > totalReviewCount ? all : undefined;
  }, [items, reviewPaths, totalReviewCount]);
  const candidateSourcePaths = useMemo(
    () => items.filter(isCandidateItem).map((item) => item.path),
    [items],
  );

  const { closeGalleryItem } = gallery;

  const [reviewFocusPath, setReviewFocusPath] = useState<string | null>(null);
  const consumeReviewFocusPath = useCallback(() => setReviewFocusPath(null), []);

  const openReviewTab = useCallback(
    (nextQueue: ReviewQueueId, focusPath?: string) => {
      if (focusPath) setReviewFocusPath(focusPath);
      void selectTab("review", { queue: nextQueue });
    },
    [selectTab],
  );

  // Opens Review on the file's own folder (same folder here, or parent folder from Starred).
  const openItemReview = useCallback(
    (nextQueue: ReviewQueueId, item: GalleryItem) => {
      setReviewFocusPath(item.path);
      if (!starredView && folder?.path) {
        void selectTab("review", { queue: nextQueue });
        return;
      }
      closeGalleryItem();
      void openFolderTab(parentFolderPath(item.path), { tab: "review", queue: nextQueue });
    },
    [closeGalleryItem, folder?.path, openFolderTab, selectTab, starredView],
  );

  const reviewGalleryItemCandidate = useCallback(
    (item: GalleryItem) => {
      if (!isCandidateItem(item)) return;
      openItemReview("candidates", item);
    },
    [openItemReview],
  );

  const resolveGalleryItemDuplicate = useCallback(
    (item: GalleryItem) => {
      if (!isDuplicateItem(item)) return;
      openItemReview("duplicates", item);
    },
    [openItemReview],
  );

  const reviewGalleryItemQuality = useCallback(
    (item: GalleryItem) => {
      if (!hasQualityFindings(item)) return;
      openItemReview("quality", item);
    },
    [openItemReview],
  );

  const resolveGalleryItemIssue = useCallback(
    (item: GalleryItem) => {
      if (!isResolvableIssueItem(item)) return;
      openItemReview("issues", item);
    },
    [openItemReview],
  );
  const settleAllCandidates = useSettleAllCandidates({
    folderLabel,
    folderItemCount: items.length,
    candidatePaths: candidateSourcePaths,
    selectedPaths,
    onSettled: refreshFolder,
  });

  // Set from useAutomationHost's return below, which in turn needs these handlers.
  const requestJobStartRef = useRef<
    (
      jobType: JobType,
      paths?: string[],
      kind?: "selected" | "visible",
      initialSettings?: unknown,
    ) => void
  >(() => {});

  const retryFailedFiles = useCallback(
    (job: Job, paths: string[]) => {
      gallery.selectOnlyPaths(paths);
      requestJobStartRef.current(job.job_type, paths, "selected", jobDialogSettings(job));
    },
    [gallery],
  );
  const runJobAgain = useCallback((job: Job) => {
    requestJobStartRef.current(job.job_type, undefined, undefined, jobDialogSettings(job));
  }, []);

  const jobSelectedItems = useMemo(
    () => (selectedPaths ? filteredItems.filter((item) => selectedPaths.has(item.path)) : []),
    [filteredItems, selectedPaths],
  );
  const openInstructionsTab = useCallback(
    (kind: "sysprompt" | "caption_rules") => void selectTab("instructions", { doc: kind }),
    [selectTab],
  );
  const automation = useAutomationHost({
    folder: folderNotFound ? undefined : folder?.path,
    breadcrumbs: folder?.breadcrumbs ?? [],
    items: orderedItems,
    viewItems: filteredItems,
    selectedItems: jobSelectedItems,
    syspromptApplies: folder?.sysprompt_applies ?? false,
    hasCaptionBackup: folder?.has_caption_backup ?? false,
    comfyEditPresetsAvailable: comfyPresets.edit,
    comfyRunPresetsAvailable: comfyPresets.run,
    comfyShowcasePresetsAvailable: comfyPresets.showcase,
    getJobPaths: gallery.getJobPaths,
    jobScopeKind: gallery.jobScopeKind,
    requestTransition,
    automation: folderAutomation,
    onEditSysprompt: openSyspromptTab,
    onEditInstructions: openInstructionsTab,
    reviewScope,
    issueCount: reviewIssueCount,
    onResolveIssues: reviewIssueCount > 0 ? () => openReviewTab("issues") : undefined,
    duplicateGroupCount,
    onResolveDuplicates:
      duplicateGroupCount > 0 && folder?.path ? () => openReviewTab("duplicates") : undefined,
    qualityCount: reviewQualityCount,
    onReviewQuality: reviewQualityCount > 0 ? () => openReviewTab("quality") : undefined,
    candidateCount,
    onReviewCandidates:
      candidateCount > 0 && folder?.path ? () => openReviewTab("candidates") : undefined,
    onOpenItem: openJobResultItem,
    onRetryFailed: retryFailedFiles,
    onRunAgain: runJobAgain,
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
    starredView,
    navigateTo,
    onOpenStarred: openStarred,
    refreshFolder: refreshFolderAndCounts,
    onCreateFolder: createFolder.openDialog,
    onRenameFolder: renameFolder.openDialog,
    onDeleteFolder: deleteFolder.openDialog,
    onEditCaptionRules: openCaptionRulesTab,
    onOpenVideoEditor: openVideoEditor,
    panel: automation.actions,
    selection: selectionActions,
    selectedCount: gallery.visibleSelectedCount,
    selectionMode: selection.selectionMode,
    selectionStarred: stars.selectionStarred,
    onStarSelection: stars.starSelection,
    visibleCount: gallery.query.filteredItems.length,
    onSelectAll: gallery.handleSelectAllPaths,
    onInvertSelection: gallery.handleInvertSelection,
    sidecarSweep,
    settleAllCandidates,
    filters: quickActionFilters,
    onOpenSettings: settings.show,
    onOpenSettingsPage: settings.showPage,
    onOpenShortcuts: shortcuts.show,
    displayMode: gallery.displayMode,
    onDisplayModeChange: gallery.setDisplayMode,
    sort: gallery.query.sort,
    onSortChange: gallery.query.setSort,
    onToggleSidebar: toggleSidebar,
    onShowStats: openStatisticsTab,
    onSearchGallery: gallery.query.setSearchQuery,
  });

  return {
    mainRef,
    sidebarToggleRef,
    openVideoEditorRef,
    transitionRef,
    requestTransition,
    starredView,
    tab,
    reviewQueue,
    instructionDoc,
    selectTab,
    unavailableStarredCount: starredView ? (starredGallery.listing?.unavailable_count ?? 0) : 0,
    openStarred,
    stars,
    folder,
    folderIsEmpty,
    showFolderUnderEditor,
    loading,
    refreshing,
    error,
    folderNotFound,
    subfolders,
    filteredSubfolders,
    items,
    orderedItems,
    reviewItems,
    reviewPaths,
    reviewScope,
    reviewCounts,
    reviewFocusPath,
    consumeReviewFocusPath,
    resolveGalleryItemIssue,
    reviewGalleryItemCandidate,
    resolveGalleryItemDuplicate,
    reviewGalleryItemQuality,
    refreshFolder,
    totalReviewCount,
    folderReviewCount,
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
    settings,
    shortcuts,
  };
}
