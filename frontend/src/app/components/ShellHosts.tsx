import {
  useCallback,
  useEffect,
  useInsertionEffect,
  useMemo,
  type ComponentProps,
  type RefObject,
} from "react";
import {
  useFolderAutomationSnapshot,
  useFolderAutomationStore,
} from "@/app/hooks/folderAutomationStore";
import { usePaletteHost } from "@/app/commands/usePaletteHost";
import { StatusBar } from "@/app/components/StatusBar";
import { TopBar } from "@/app/components/TopBar";
import { WorkspaceSidebar } from "@/app/components/WorkspaceSidebar";
import { useReviewEditReturn } from "@/app/hooks/useReviewEditReturn";
import { isCandidateItem } from "@/entities/asset/model/candidateReview";
import { countDuplicates } from "@/entities/asset/model/duplicates";
import { countResolvableIssues } from "@/entities/asset/model/issues";
import { countQualityFindings } from "@/entities/asset/model/quality";
import { countFileFilters } from "@/entities/folder/query";
import { useSelectedPaths } from "@/entities/asset/selectionStore";
import type { InstructionKind } from "@/entities/caption/folderInstructions";
import type { FolderTab, ReviewQueueId } from "@/entities/navigation/folderHistory";
import { useViewerEditExpanded } from "@/entities/navigation/viewerStore";
import type { AutomationActions } from "@/entities/operation/automationActions";
import { useExternalJobs } from "@/entities/operation/externalJobsQuery";
import { isActiveJobStatus } from "@/entities/operation/jobs";
import { useLiveJobs } from "@/entities/operation/jobQueries";
import type { EmbeddedGenerateWorkflow } from "@/entities/operation/types";
import { anvilBuddyWork } from "@/features/activity/anvilBuddyWork";
import { useStarActions } from "@/features/files/useStarActions";
import { computeReviewSummary } from "@/features/review/reviewSummary";
import { useSettleAllCandidates } from "@/features/review/useSettleAllCandidates";
import { useSidecarSweep } from "@/features/review/useSidecarSweep";
import { openSettingsDialog } from "@/features/settings/openSettingsDialog";
import { openShortcutsDialog } from "@/features/shortcuts/openShortcutsDialog";
import type { WorkspaceTransition } from "@/shared/hooks/useWorkspaceTransitions";
import { deferNonCriticalWork } from "@/shared/lib/defer";
import { parentFolderPath } from "@/shared/lib/folderPath";
import { useHasOpenOverlay } from "@/shared/overlays/overlayStore";
import type { FolderResponse, GalleryItem } from "@/shared/types";
import { InstructionsWorkspace } from "@/workspaces/instructions/InstructionsWorkspace";
import {
  useGallerySessionSnapshot,
  useGallerySessionStore,
} from "@/workspaces/library/gallerySessionStore";
import { LibraryInspector } from "@/workspaces/library/LibraryInspector";
import { preloadGalleryItemDialog } from "@/workspaces/library/preloadGalleryItemDialog";
import { useGalleryOverlays } from "@/workspaces/library/useGalleryOverlays";
import { useGallerySelectionActions } from "@/workspaces/library/useGallerySelectionActions";
import { ReviewWorkspace } from "@/workspaces/review/ReviewWorkspace";
import { StatisticsWorkspace } from "@/workspaces/statistics/StatisticsWorkspace";

const EMPTY_ITEMS: GalleryItem[] = [];
const EMPTY_FILE_FILTER_COUNTS = countFileFilters([]);

function useActiveSelectionPaths(filteredItems: readonly GalleryItem[]): Set<string> | null {
  const selectedPaths = useSelectedPaths();
  return useMemo(() => {
    if (selectedPaths.size === 0) return null;
    const visible = new Set<string>();
    for (const item of filteredItems) {
      if (selectedPaths.has(item.file.path)) visible.add(item.file.path);
    }
    return visible.size > 0 ? visible : null;
  }, [filteredItems, selectedPaths]);
}

/** Subscribes to live job status and caption count so SSE ticks never re-render AppContent. */
export function SidebarHost({
  folder,
  folderNotFound = false,
  loading = false,
  ...props
}: Omit<
  ComponentProps<typeof WorkspaceSidebar>,
  "activeJobFolders" | "buddyWork" | "currentFolder" | "currentFolderStats"
> & { folder: FolderResponse | null; folderNotFound?: boolean; loading?: boolean }) {
  const { jobs } = useLiveJobs();
  const { jobs: externalJobs } = useExternalJobs();
  const session = useGallerySessionSnapshot();
  const activeJobFolders = useMemo(
    () => jobs.filter((job) => isActiveJobStatus(job.status)).map((job) => job.folder),
    [jobs],
  );
  // Missing or unverified folders must not be injected into Recent or claim 0 files.
  const currentFolder = folder && !folderNotFound && !loading ? folder.path : undefined;
  const currentFolderStats = useMemo(
    () =>
      currentFolder && session
        ? { total: session.items.length, captioned: session.query.captionedCount }
        : undefined,
    [currentFolder, session],
  );
  return (
    <WorkspaceSidebar
      {...props}
      currentFolder={currentFolder}
      currentFolderStats={currentFolderStats}
      activeJobFolders={activeJobFolders}
      buddyWork={anvilBuddyWork(jobs, externalJobs)}
    />
  );
}

/** Subscribes to gallery session and selection strictly for TopBar's review counts. */
export function TopBarHost(
  props: Omit<ComponentProps<typeof TopBar>, "reviewCount" | "reviewTotal" | "automation">,
) {
  const session = useGallerySessionSnapshot();
  const automation = useFolderAutomationSnapshot();
  const items = session?.items ?? EMPTY_ITEMS;
  const filteredItems = session?.query.filteredItems ?? EMPTY_ITEMS;
  const sort = session?.query.sort ?? "name-asc";
  const isFiltered = Boolean(
    session && (session.query.hasActiveSearch || session.query.hasActiveFilters),
  );
  const activeSelectionPaths = useActiveSelectionPaths(filteredItems);
  const orphanedCandidateCount = props.folderNotFound
    ? 0
    : (props.folder?.orphaned_candidate_count ?? 0);
  const reviewSummary = useMemo(
    () =>
      computeReviewSummary(
        items,
        filteredItems,
        sort,
        isFiltered,
        activeSelectionPaths,
        orphanedCandidateCount,
      ),
    [activeSelectionPaths, filteredItems, isFiltered, items, orphanedCandidateCount, sort],
  );
  if (!automation) return null;
  return (
    <TopBar
      {...props}
      automation={automation.actions}
      reviewCount={reviewSummary.totalReviewCount}
      reviewTotal={reviewSummary.folderReviewCount}
    />
  );
}

/** Subscribes strictly to gallery counts; never re-renders when selection toggles. */
export function StatusBarHost(
  props: Omit<ComponentProps<typeof StatusBar>, "totalFiles" | "visibleFiles" | "captionedCount">,
) {
  const session = useGallerySessionSnapshot();
  return (
    <StatusBar
      {...props}
      totalFiles={session?.items.length ?? 0}
      visibleFiles={session?.query.filteredItems.length ?? 0}
      captionedCount={session?.query.captionedCount ?? 0}
    />
  );
}

interface PaletteHostProps {
  openRef: RefObject<(() => void) | null>;
  folder: FolderResponse | null;
  folderLabel: string;
  folderNotFound: boolean;
  starredView: boolean;
  items: readonly GalleryItem[];
  navigateTo: (path?: string) => void | Promise<void>;
  onOpenStarred: () => void;
  refreshFolder: () => void | Promise<void>;
  onCreateFolder: () => void;
  onRenameFolder?: () => void;
  onDeleteFolder?: () => void;
  onEditCaptionRules: () => void;
  onOpenVideoEditor: () => void;
  onNewStudioProject: () => void;
  onShowStats: () => void;
  onToggleSidebar: () => void;
}

/** Leaf command palette host: isolates selection, filter, and sweep state from `AppContent`. */
export function PaletteHost({
  openRef,
  folder,
  folderLabel,
  folderNotFound,
  starredView,
  items,
  navigateTo,
  onOpenStarred,
  refreshFolder,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onEditCaptionRules,
  onOpenVideoEditor,
  onNewStudioProject,
  onShowStats,
  onToggleSidebar,
}: PaletteHostProps) {
  const session = useGallerySessionSnapshot();
  const automation = useFolderAutomationSnapshot();
  const filteredItems = session?.query.filteredItems ?? EMPTY_ITEMS;
  const activeSelectionPaths = useActiveSelectionPaths(filteredItems);
  const selectedItems = useMemo(
    () =>
      activeSelectionPaths
        ? filteredItems.filter((item) => activeSelectionPaths.has(item.file.path))
        : EMPTY_ITEMS,
    [activeSelectionPaths, filteredItems],
  );
  const visiblePaths = useMemo(() => filteredItems.map((item) => item.file.path), [filteredItems]);
  const stars = useStarActions({ starredView, selectedItems });
  const noopAsync = useCallback(async () => {}, []);
  const selectionActions = useGallerySelectionActions({
    currentFolder: folder?.path,
    visiblePaths,
    onDeleted: session?.onGalleryItemsDeleted ?? noopAsync,
    onMoved: session?.onGalleryItemsMoved ?? noopAsync,
    onCopied: session?.onGalleryItemsCopied ?? noopAsync,
    overlayKey: "palette-selection-actions",
  });

  const issueCount = useMemo(() => countResolvableIssues([...items]), [items]);
  const duplicateCount = useMemo(() => countDuplicates([...items]), [items]);
  const qualityCount = useMemo(() => countQualityFindings([...items]), [items]);
  const emptyCaptionCount = useMemo(
    () => items.filter((item) => item.caption.status === "empty").length,
    [items],
  );
  const candidatePaths = useMemo(
    () => items.filter(isCandidateItem).map((item) => item.file.path),
    [items],
  );

  const sidecarSweep = useSidecarSweep({
    folderPath: folder?.path,
    folderLabel,
    issueCount,
    duplicateCount,
    qualityCount,
    emptyCaptionCount,
    onSwept: () => void refreshFolder(),
  });
  const settleAllCandidates = useSettleAllCandidates({
    folderPath: folder?.path,
    folderLabel,
    folderItemCount: items.length,
    candidatePaths,
    selectedPaths: activeSelectionPaths,
    onSettled: () => void refreshFolder(),
  });

  const query = session?.query;
  const noop = useCallback(() => {}, []);
  const paletteFilters = useMemo(
    () => ({
      hasActiveFilters: query?.hasActiveFilters ?? false,
      mediaType: query?.mediaTypeFilter ?? "all",
      caption: query?.filter ?? "all",
      file: query?.fileFilter ?? "all",
      counts: {
        mediaType: query?.mediaTypeFilterCounts ?? { all: 0, image: 0, video: 0, audio: 0 },
        caption: query?.filterCounts ?? { all: 0, captioned: 0, issue: 0, uncaptioned: 0 },
        file: query?.fileFilterCounts ?? EMPTY_FILE_FILTER_COUNTS,
      },
      onSelectMediaType: query?.setMediaTypeFilter ?? noop,
      onSelectCaption: query?.setFilter ?? noop,
      onSelectFile: query?.setFileFilter ?? noop,
      onReset: query?.resetFilters ?? noop,
    }),
    [noop, query],
  );

  const fallbackAutomationActions = useMemo<AutomationActions>(
    () => ({
      job: null,
      queuedJobs: [],
      workflows: {
        workflows: [],
        startingWorkflow: null,
        onRunWorkflow: noop,
        onEditWorkflows: noop,
      },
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
      onEditSysprompt: noop,
      onRequestStart: noop,
      cancellingJob: false,
      onCancelJob: noop,
      onShowJobs: noop,
      issueCount: 0,
      duplicateGroupCount: 0,
      qualityCount: 0,
      candidateCount: 0,
    }),
    [noop],
  );

  const quickAction = usePaletteHost({
    folder,
    folderNotFound,
    starredView,
    navigateTo,
    onOpenStarred,
    refreshFolder,
    onCreateFolder,
    onRenameFolder,
    onDeleteFolder,
    onEditCaptionRules,
    onOpenVideoEditor,
    onNewStudioProject,
    panel: automation?.actions ?? fallbackAutomationActions,
    selection: selectionActions,
    selectedCount: activeSelectionPaths?.size ?? 0,
    selectionMode: activeSelectionPaths !== null,
    selectionStarred: stars.selectionStarred,
    onStarSelection: stars.starSelection,
    visibleCount: filteredItems.length,
    onSelectAll: session?.handleSelectAllPaths ?? noop,
    onInvertSelection: session?.handleInvertSelection ?? noop,
    sidecarSweep,
    settleAllCandidates,
    filters: paletteFilters,
    onOpenSettings: () => openSettingsDialog(),
    onOpenSettingsPage: openSettingsDialog,
    onOpenShortcuts: openShortcutsDialog,
    displayMode: session?.displayMode ?? "large",
    onDisplayModeChange: session?.setDisplayMode ?? noop,
    sort: query?.sort ?? "name-asc",
    onSortChange: query?.setSort ?? noop,
    onToggleSidebar,
    onShowStats,
    onSearchGallery: query?.setSearchQuery ?? noop,
  });

  useInsertionEffect(() => {
    openRef.current = quickAction.show;
  });

  return null;
}

interface ReviewEditReturnHostProps {
  activeTab: FolderTab;
  items: GalleryItem[];
  selectTab: (
    nextTab: FolderTab,
    options?: { queue?: ReviewQueueId; doc?: InstructionKind; replace?: boolean },
  ) => Promise<void>;
  focusReviewOn: (path: string) => void;
  goBack: () => void;
  onEditItemRef: RefObject<((item: GalleryItem) => void) | null>;
}

/** Stays mounted across tab switches so closing an editor opened from Review returns there. */
export function ReviewEditReturnHost({
  activeTab,
  items,
  selectTab,
  focusReviewOn,
  goBack,
  onEditItemRef,
}: ReviewEditReturnHostProps) {
  const editing = useViewerEditExpanded();
  const openGalleryItem = useCallback(
    (path: string, mode?: "edit" | "frame") =>
      useGallerySessionStore.getState().session?.openGalleryItem(path, mode) ?? "missing",
    [],
  );
  const closeGalleryItem = useCallback(
    () => useGallerySessionStore.getState().session?.closeGalleryItem(),
    [],
  );
  const handleEditReviewItem = useReviewEditReturn({
    tab: activeTab,
    editing,
    items,
    selectTab,
    openGalleryItem,
    closeGalleryItem,
    focusReviewOn,
    goBack,
  });

  useInsertionEffect(() => {
    onEditItemRef.current = handleEditReviewItem;
  });

  return null;
}

interface ReviewWorkspaceHostProps {
  folderPath: string;
  loading: boolean;
  items: GalleryItem[];
  orphanedCandidateCount: number;
  queue: ReviewQueueId | undefined;
  focusPath: string | null;
  onConsumeFocusPath: () => void;
  selectTab: (
    nextTab: FolderTab,
    options?: { queue?: ReviewQueueId; doc?: InstructionKind; replace?: boolean },
  ) => Promise<void>;
  onEditItem: (item: GalleryItem) => void;
  onRefreshFolder: () => void;
  transitionRef: RefObject<WorkspaceTransition | null>;
  editorOpen: boolean;
}

export function ReviewWorkspaceHost({
  folderPath,
  loading,
  items,
  orphanedCandidateCount,
  queue,
  focusPath,
  onConsumeFocusPath,
  selectTab,
  onEditItem,
  onRefreshFolder,
  transitionRef,
  editorOpen,
}: ReviewWorkspaceHostProps) {
  const session = useGallerySessionSnapshot();
  const automation = useFolderAutomationSnapshot();
  const hasOpenOverlay = useHasOpenOverlay();
  const filteredItems = session?.query.filteredItems ?? items;
  const sort = session?.query.sort ?? "name-asc";
  const isFiltered = Boolean(
    session && (session.query.hasActiveSearch || session.query.hasActiveFilters),
  );
  const activeSelectionPaths = useActiveSelectionPaths(filteredItems);
  const summary = useMemo(
    () =>
      computeReviewSummary(
        items,
        filteredItems,
        sort,
        isFiltered,
        activeSelectionPaths,
        orphanedCandidateCount,
      ),
    [activeSelectionPaths, filteredItems, isFiltered, items, orphanedCandidateCount, sort],
  );

  if (!session || !automation) return null;

  return (
    <ReviewWorkspace
      folderPath={folderPath}
      loading={loading}
      summary={summary}
      queue={queue}
      focusPath={focusPath}
      onConsumeFocusPath={onConsumeFocusPath}
      onSelectQueue={(nextQueue) => void selectTab("review", { queue: nextQueue, replace: true })}
      onCaptionSaved={session.onCaptionSaved}
      onItemsDeleted={session.onGalleryItemsDeleted}
      onRefreshFolder={onRefreshFolder}
      onEditItem={onEditItem}
      onRequestJob={automation.requestStart}
      onGenerateFromWorkflow={automation.openEmbeddedGenerate}
      transitionRef={transitionRef}
      suspended={hasOpenOverlay || editorOpen}
    />
  );
}

interface StatisticsWorkspaceHostProps {
  folderPath: string;
  onOpenFiles: () => void;
  onOpenReview: () => void;
  onOpenItem: (path: string) => void;
}

export function StatisticsWorkspaceHost({
  folderPath,
  onOpenFiles,
  onOpenReview,
  onOpenItem,
}: StatisticsWorkspaceHostProps) {
  const session = useGallerySessionSnapshot();
  const items = session?.items ?? EMPTY_ITEMS;
  const filteredItems = session?.query.filteredItems ?? EMPTY_ITEMS;
  const sort = session?.query.sort ?? "name-asc";
  const summary = useMemo(
    () => computeReviewSummary(items, filteredItems, sort, false, null),
    [filteredItems, items, sort],
  );
  if (!session) return null;
  return (
    <StatisticsWorkspace
      folderPath={folderPath}
      items={summary.orderedItems}
      filteredItems={filteredItems}
      onOpenFiles={onOpenFiles}
      onOpenReview={onOpenReview}
      onOpenItem={onOpenItem}
    />
  );
}

export function InstructionsWorkspaceHost(
  props: Omit<ComponentProps<typeof InstructionsWorkspace>, "onSaved" | "onRequestJob">,
) {
  const onSaved = useCallback<ComponentProps<typeof InstructionsWorkspace>["onSaved"]>(
    (kind, saved) => useGallerySessionStore.getState().session?.onInstructionsSaved(kind, saved),
    [],
  );
  const onRequestJob = useCallback<ComponentProps<typeof InstructionsWorkspace>["onRequestJob"]>(
    (jobType) => useFolderAutomationStore.getState().snapshot?.requestStart(jobType),
    [],
  );
  return <InstructionsWorkspace {...props} onSaved={onSaved} onRequestJob={onRequestJob} />;
}

interface LibraryInspectorHostProps {
  activeTab: FolderTab;
  folderPath: string | undefined;
  starredView: boolean;
  hasCaptionBackup: boolean;
  transitionRef: RefObject<WorkspaceTransition | null>;
  editorOpen: boolean;
  onResolveIssue: (item: GalleryItem) => void;
  onReviewCandidate: (item: GalleryItem) => void;
  onResolveDuplicate: (item: GalleryItem) => void;
  onReviewQuality: (item: GalleryItem) => void;
  onShowInFolder: (path: string, folder: string) => void;
}

export function LibraryInspectorHost({
  activeTab,
  folderPath,
  starredView,
  hasCaptionBackup,
  transitionRef,
  editorOpen,
  onResolveIssue,
  onReviewCandidate,
  onResolveDuplicate,
  onReviewQuality,
  onShowInFolder,
}: LibraryInspectorHostProps) {
  const session = useGallerySessionSnapshot();
  const automation = useFolderAutomationSnapshot();
  const hasOpenOverlay = useHasOpenOverlay();
  const { toggleStar } = useStarActions({ starredView, selectedItems: EMPTY_ITEMS });
  const overlays = useGalleryOverlays({
    images: session?.dialogImages ?? EMPTY_ITEMS,
    filteredItems: session?.dialogFilteredItems ?? EMPTY_ITEMS,
    folderResetToken: session?.folderResetToken ?? 0,
  });

  const hasItems = Boolean(session && (session.items.length > 0 || session.models.length > 0));
  useEffect(() => {
    if (!hasItems) return;
    return deferNonCriticalWork(preloadGalleryItemDialog);
  }, [hasItems]);

  const showInFolder = useCallback(
    (item: GalleryItem) => onShowInFolder(item.file.path, parentFolderPath(item.file.path)),
    [onShowInFolder],
  );
  const autoCaptionSingle = useCallback(
    (item: GalleryItem) =>
      useFolderAutomationStore
        .getState()
        .snapshot?.requestStart("auto_caption", [item.file.path], "selected"),
    [],
  );
  const generateFromWorkflow = useCallback(
    (workflow: EmbeddedGenerateWorkflow) =>
      useFolderAutomationStore.getState().snapshot?.openEmbeddedGenerate(workflow),
    [],
  );
  const showcaseModel = useCallback(
    () => useFolderAutomationStore.getState().snapshot?.actions.onOpenJobSheet?.("comfy_showcase"),
    [],
  );

  const itemDialog = useMemo(
    () =>
      session
        ? {
            selectedPath: overlays.selectedPath,
            items: overlays.dialogItems,
            index: overlays.selectedIndex,
            openIntent: overlays.openIntent,
            searchQuery: session.query.highlightQuery,
            searchRegex: session.query.searchRegex,
            focusView: overlays.focusView,
            onFocusViewChange: overlays.setFocusView,
            onEditExpandedChange: overlays.setEditExpanded,
            onClose: overlays.closeGalleryItem,
            onPrevious: overlays.goToPrevious,
            onNext: overlays.goToNext,
            onGoTo: overlays.goToIndex,
            onDeleted: session.onGalleryItemDeleted,
            onRenamed: session.onGalleryItemRenamed,
            onMoved: session.onGalleryItemsMoved,
            onCopied: session.onGalleryItemsCopied,
          }
        : null,
    [
      overlays.closeGalleryItem,
      overlays.dialogItems,
      overlays.focusView,
      overlays.goToIndex,
      overlays.goToNext,
      overlays.goToPrevious,
      overlays.openIntent,
      overlays.selectedIndex,
      overlays.selectedPath,
      overlays.setEditExpanded,
      overlays.setFocusView,
      session,
    ],
  );

  if (
    activeTab !== "files" ||
    !session ||
    !automation ||
    !itemDialog ||
    !itemDialog.selectedPath ||
    itemDialog.index < 0
  ) {
    return null;
  }

  return (
    <LibraryInspector
      itemDialog={itemDialog}
      folderPath={folderPath}
      starredView={starredView}
      hasCaptionBackup={hasCaptionBackup}
      transitionRef={transitionRef}
      suspended={editorOpen || hasOpenOverlay}
      onCaptionSaved={session.onCaptionSaved}
      onResolveIssue={onResolveIssue}
      onReviewCandidate={onReviewCandidate}
      onResolveDuplicate={onResolveDuplicate}
      onReviewQuality={onReviewQuality}
      onAutoCaptionItem={!starredView ? autoCaptionSingle : undefined}
      onGenerateFromWorkflow={generateFromWorkflow}
      onShowcaseModel={starredView ? undefined : showcaseModel}
      onToggleStar={toggleStar}
      onShowInFolder={starredView ? showInFolder : undefined}
    />
  );
}
