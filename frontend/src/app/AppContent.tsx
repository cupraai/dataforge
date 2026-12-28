import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useInsertionEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { usePaletteHost } from "@/app/commands/usePaletteHost";
import { ActivityButton } from "@/app/components/ActivityButton";
import { AppOverlays } from "@/app/components/AppOverlays";
import { StatusBar } from "@/app/components/StatusBar";
import { TopBar } from "@/app/components/TopBar";
import { WorkspaceSidebar } from "@/app/components/WorkspaceSidebar";
import { useFolderAutomationHost } from "@/app/hooks/useFolderAutomationHost";
import { useFolderShellDialogs } from "@/app/hooks/useFolderShellDialogs";
import { useReviewEditReturn } from "@/app/hooks/useReviewEditReturn";
import { useSidebarState } from "@/app/hooks/useSidebarState";
import { ThumbnailProvider } from "@/entities/asset/thumbnails/ThumbnailProvider";
import { useActivityPanelStore } from "@/entities/operation/activityPanelStore";
import { useExternalJobs } from "@/entities/operation/externalJobsQuery";
import { isActiveJobStatus } from "@/entities/operation/jobs";
import { useLiveJobs } from "@/entities/operation/jobQueries";
import { VideoEditorContext } from "@/entities/project/VideoEditorContext";
import { VIDEO_PROJECTS_QUERY_KEY } from "@/entities/project/useVideoProjectList";
import { ActivityPanel } from "@/features/activity/ActivityPanel";
import { anvilBuddyWork } from "@/features/activity/anvilBuddyWork";
import { useJobOutcomeNotificationActions } from "@/features/activity/useJobOutcomeNotificationActions";
import { useJobUndoNotifications } from "@/features/activity/useJobUndoNotifications";
import { useStarActions } from "@/features/files/useStarActions";
import { GallerySelectionProvider } from "@/features/gallery/GallerySelectionContext";
import { useGalleryCardActions } from "@/features/gallery/hooks/useGalleryCardActions";
import { useGallerySelection } from "@/features/gallery/hooks/useGallerySelection";
import { computeReviewSummary } from "@/features/review/reviewSummary";
import { useSettingsDialogState } from "@/features/settings/useSettingsDialogState";
import { openShortcutsDialog } from "@/features/shortcuts/openShortcutsDialog";
import { STARRED_VIEW_KEY } from "@/shared/constants";
import { useMediaQuery } from "@/shared/hooks/useMediaQuery";
import { useWorkspaceTransitions } from "@/shared/hooks/useWorkspaceTransitions";
import { classNames } from "@/shared/lib/classNames";
import { folderKey, foldersMatch, parentFolderPath } from "@/shared/lib/folderPath";
import { OverlayHost } from "@/shared/overlays/OverlayHost";
import { useHasOpenOverlay } from "@/shared/overlays/overlayStore";
import type { GalleryItem } from "@/shared/types";
import { ErrorBoundary } from "@/shared/ui/ErrorBoundary";
import { InstructionsWorkspace } from "@/workspaces/instructions/InstructionsWorkspace";
import { LibraryInspector } from "@/workspaces/library/LibraryInspector";
import { LibraryWorkspace } from "@/workspaces/library/LibraryWorkspace";
import { useGallerySelectionActions } from "@/workspaces/library/useGallerySelectionActions";
import { useGallerySession } from "@/workspaces/library/useGallerySession";
import { useLibraryFolder } from "@/workspaces/library/useLibraryFolder";
import { ReviewWorkspace } from "@/workspaces/review/ReviewWorkspace";
import { useReviewActions } from "@/workspaces/review/useReviewActions";
import { StatisticsWorkspace } from "@/workspaces/statistics/StatisticsWorkspace";
import { useExportNotifications } from "@/workspaces/timeline/hooks/useExportNotifications";
import { useVideoEditorRoute } from "@/workspaces/timeline/hooks/useVideoEditorRoute";

const VideoEditorWorkspace = lazy(() =>
  import("@/workspaces/timeline/components/VideoEditorWorkspace").then((module) => ({
    default: module.VideoEditorWorkspace,
  })),
);

/** How long an exported video may take to show up in the listing before the open gives up. */
const OPEN_EXPORT_TIMEOUT_MS = 15_000;

/** Subscribes to live job status in isolation so SSE ticks do not re-render the gallery. */
function SidebarHost(
  props: Omit<ComponentProps<typeof WorkspaceSidebar>, "activeJobFolders" | "buddyWork">,
) {
  const { jobs } = useLiveJobs();
  const { jobs: externalJobs } = useExternalJobs();
  const activeJobFolders = useMemo(
    () => jobs.filter((job) => isActiveJobStatus(job.status)).map((job) => job.folder),
    [jobs],
  );
  return (
    <WorkspaceSidebar
      {...props}
      activeJobFolders={activeJobFolders}
      buddyWork={anvilBuddyWork(jobs, externalJobs)}
    />
  );
}

export function AppContent() {
  const { transitionRef, requestTransition } = useWorkspaceTransitions();
  const sidebarToggleRef = useRef<(() => void) | null>(null);
  const openVideoEditorRef = useRef<(() => void) | null>(null);
  const toggleSidebar = useCallback(() => sidebarToggleRef.current?.(), []);
  const openVideoEditor = useCallback(() => openVideoEditorRef.current?.(), []);
  const selection = useGallerySelection();
  const sidebar = useSidebarState();
  const settings = useSettingsDialogState();
  const narrowActivity = useMediaQuery("(max-width: 979px)");

  const lib = useLibraryFolder({ clearSelection: selection.clearSelection, requestTransition });
  const {
    folder,
    folderNotFound,
    folderIsEmpty,
    starredView,
    items,
    loading,
    selectTab,
    navigateTo,
    showFolderUnderEditor,
  } = lib;

  const gallery = useGallerySession({
    selection,
    items,
    models: lib.models,
    folderPath: folder?.path,
    viewKey: starredView ? STARRED_VIEW_KEY : folder?.path,
    setFolder: lib.setFolder,
    patchItems: lib.patchItems,
    refreshFolder: lib.refreshFolder,
    syncBaseline: lib.syncBaseline,
    requestTransition,
  });
  const { query, openGalleryItem, closeGalleryItem, itemDialog } = gallery;
  const { onFocusViewChange } = itemDialog;
  const { resetFilters, setSearchQuery, hasActiveSearch } = query;

  const activeSelectionPaths =
    selection.selectionMode && gallery.visibleSelectedCount > 0
      ? gallery.visibleSelectedPaths
      : null;
  const selectedItems = useMemo(
    () => query.filteredItems.filter((item) => gallery.visibleSelectedPaths.has(item.file.path)),
    [gallery.visibleSelectedPaths, query.filteredItems],
  );
  const stars = useStarActions({ starredView, selectedItems });
  const selectionActions = useGallerySelectionActions({
    currentFolder: folder?.path,
    visibleSelectedPaths: gallery.visibleSelectedPaths,
    visibleSelectedCount: gallery.visibleSelectedCount,
    onDeleted: gallery.onGalleryItemsDeleted,
    onMoved: gallery.onGalleryItemsMoved,
    onCopied: gallery.onGalleryItemsCopied,
  });
  const folderDialogs = useFolderShellDialogs({
    folderPath: folder?.path,
    folderLabel: lib.folderLabel,
    folderNotFound,
    folderIsEmpty,
    loading,
    hasFolder: Boolean(folder),
    refreshFolder: lib.refreshFolder,
    navigateTo,
    syncBaseline: lib.syncBaseline,
  });

  const isFiltered = hasActiveSearch || query.hasActiveFilters;
  const reviewSummary = useMemo(
    () =>
      computeReviewSummary(
        items,
        query.filteredItems,
        query.sort,
        isFiltered,
        activeSelectionPaths,
      ),
    [activeSelectionPaths, isFiltered, items, query.filteredItems, query.sort],
  );
  const review = useReviewActions({
    folderPath: folder?.path,
    folderLabel: lib.folderLabel,
    starredView,
    items,
    issueCount: gallery.issueCount,
    selectedPaths: activeSelectionPaths,
    refreshFolder: lib.refreshFolder,
    closeGalleryItem,
    selectTab,
    openFolderTab: lib.openFolderTab,
  });
  const { automation, autoCaptionSingle } = useFolderAutomationHost({
    folder,
    folderNotFound,
    gallery,
    reviewSummary,
    selectedPaths: activeSelectionPaths,
    folderAutomation: folderDialogs.folderAutomation,
    requestTransition,
    selectTab,
    openReviewTab: review.openTab,
  });

  const queryClient = useQueryClient();
  // Leaving the editor re-reads drafts so freshly saved or renamed projects appear promptly.
  const editor = useVideoEditorRoute(
    useCallback(() => {
      void queryClient.invalidateQueries({ queryKey: VIDEO_PROJECTS_QUERY_KEY });
    }, [queryClient]),
  );
  const editorRequest = editor.request;
  const { open: openEditor, close: closeEditor, switchTo: switchEditor } = editor;
  useInsertionEffect(() => {
    sidebarToggleRef.current = editorRequest === null ? sidebar.toggle : null;
    openVideoEditorRef.current = folder
      ? () => openEditor({ kind: "new", path: folder.path })
      : null;
  });

  const editorLauncher = useMemo(
    () => ({
      open: (path: string) => openEditor({ kind: "video", path }),
      openProject: (path: string) => openEditor({ kind: "project", path }),
      isOpen: editorRequest !== null,
    }),
    [editorRequest, openEditor],
  );
  const cardActions = useGalleryCardActions({
    requestTransition,
    openItem: openGalleryItem,
    openInVideoEditor: editorLauncher.open,
    startTransferFor: selectionActions.startTransferFor,
    openDeleteConfirmFor: selectionActions.openDeleteConfirmFor,
    onResolveIssue: review.resolveIssue,
    onReviewCandidate: review.reviewCandidate,
    onResolveDuplicate: review.resolveDuplicate,
    onReviewQuality: review.reviewQuality,
    onRenamed: gallery.onGalleryItemRenamed,
    onToggleStar: stars.toggleStar,
  });

  // Memoized: an inline bag would change identity every render and defeat the palette's memo.
  const paletteFilters = useMemo(
    () => ({
      hasActiveFilters: query.hasActiveFilters,
      mediaType: query.mediaTypeFilter,
      caption: query.filter,
      file: query.fileFilter,
      counts: {
        mediaType: query.mediaTypeFilterCounts,
        caption: query.filterCounts,
        file: query.fileFilterCounts,
      },
      onSelectMediaType: query.setMediaTypeFilter,
      onSelectCaption: query.setFilter,
      onSelectFile: query.setFileFilter,
      onReset: resetFilters,
    }),
    [
      query.fileFilter,
      query.fileFilterCounts,
      query.filter,
      query.filterCounts,
      query.hasActiveFilters,
      query.mediaTypeFilter,
      query.mediaTypeFilterCounts,
      query.setFileFilter,
      query.setFilter,
      query.setMediaTypeFilter,
      resetFilters,
    ],
  );
  const openCaptionRulesTab = useCallback(
    () => void selectTab("instructions", { doc: "caption_rules" }),
    [selectTab],
  );
  const openStatisticsTab = useCallback(() => void selectTab("statistics"), [selectTab]);
  const quickAction = usePaletteHost({
    folder,
    folderNotFound,
    starredView,
    navigateTo,
    onOpenStarred: lib.openStarred,
    refreshFolder: lib.refreshFolderAndCounts,
    onCreateFolder: folderDialogs.createFolder.openDialog,
    onRenameFolder: folderDialogs.renameFolder.openDialog,
    onDeleteFolder: folderDialogs.deleteFolder.openDialog,
    onEditCaptionRules: openCaptionRulesTab,
    onOpenVideoEditor: openVideoEditor,
    panel: automation.actions,
    selection: selectionActions,
    selectedCount: gallery.visibleSelectedCount,
    selectionMode: selection.selectionMode,
    selectionStarred: stars.selectionStarred,
    onStarSelection: stars.starSelection,
    visibleCount: query.filteredItems.length,
    onSelectAll: gallery.handleSelectAllPaths,
    onInvertSelection: gallery.handleInvertSelection,
    sidecarSweep: review.sidecarSweep,
    settleAllCandidates: review.settleAllCandidates,
    filters: paletteFilters,
    onOpenSettings: settings.show,
    onOpenSettingsPage: settings.showPage,
    onOpenShortcuts: openShortcutsDialog,
    displayMode: gallery.displayMode,
    onDisplayModeChange: gallery.setDisplayMode,
    sort: query.sort,
    onSortChange: query.setSort,
    onToggleSidebar: toggleSidebar,
    onShowStats: openStatisticsTab,
    onSearchGallery: setSearchQuery,
  });

  // A file to open once its folder is shown: a fresh export, or a starred file's own folder.
  const [pendingOpen, setPendingOpen] = useState<{ path: string; folder: string } | null>(null);
  useEffect(() => {
    if (!pendingOpen) return;
    const arrived = !loading && foldersMatch(folder?.path, pendingOpen.folder);
    const key = folderKey(pendingOpen.path);
    const target = arrived && query.filteredItems.find((item) => folderKey(item.file.path) === key);
    if (target) {
      // Opening may start a workspace transition, so it waits for the commit.
      // oxlint-disable-next-line react-hooks/set-state-in-effect -- paired with the open
      setPendingOpen(null);
      openGalleryItem(target.file.path);
      return;
    }
    const timer = window.setTimeout(() => setPendingOpen(null), OPEN_EXPORT_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [folder?.path, loading, openGalleryItem, pendingOpen, query.filteredItems]);

  const openExport = useCallback(
    (path: string) => {
      closeEditor(() => {
        const target = parentFolderPath(path);
        if (!foldersMatch(folder?.path, target)) void navigateTo(target);
        setPendingOpen({ path, folder: target });
      });
    },
    [closeEditor, folder?.path, navigateTo],
  );
  const openProjectElsewhere = useCallback(
    (path: string) =>
      switchEditor({ kind: "project", path }, () => showFolderUnderEditor(parentFolderPath(path))),
    [showFolderUnderEditor, switchEditor],
  );
  const openFocusItem = useCallback(
    (path: string) => {
      onFocusViewChange(true);
      openGalleryItem(path);
    },
    [onFocusViewChange, openGalleryItem],
  );
  const showInFolder = useCallback(
    (item: GalleryItem) => {
      const target = parentFolderPath(item.file.path);
      void navigateTo(target);
      setPendingOpen({ path: item.file.path, folder: target });
    },
    [navigateTo],
  );
  const handleResetAllFilters = useCallback(() => {
    resetFilters();
    if (hasActiveSearch) setSearchQuery("");
  }, [hasActiveSearch, resetFilters, setSearchQuery]);

  useExportNotifications(editorRequest === null ? openExport : null);
  useJobUndoNotifications();
  const showJob = useActivityPanelStore((state) => state.showJob);
  const openActivity = useActivityPanelStore((state) => state.openActivity);
  useJobOutcomeNotificationActions({
    currentFolder: folder?.path,
    actions: automation.actions,
    showJob,
  });

  const activeTab = starredView ? "files" : lib.tab;
  const showInspector =
    activeTab === "files" && Boolean(itemDialog.selectedPath) && itemDialog.index >= 0;
  const inspectorDocked = showInspector && !gallery.focusView && !gallery.editExpanded;
  const router = useRouter();
  const handleEditReviewItem = useReviewEditReturn({
    tab: activeTab,
    editing: gallery.editExpanded,
    items,
    selectTab,
    openGalleryItem,
    closeGalleryItem,
    focusReviewOn: review.focusReviewOn,
    goBack: () => router.history.back(),
  });

  const hasOpenOverlay = useHasOpenOverlay();
  const reviewSuspended =
    quickAction.open ||
    settings.open ||
    hasOpenOverlay ||
    Boolean(automation.jobSheet) ||
    Boolean(automation.jobStartConfirm.pending) ||
    Boolean(automation.workflowOverlays.editor || automation.workflowOverlays.run) ||
    editorRequest !== null ||
    Boolean(folderDialogs.fileDrop.overlay) ||
    Boolean(folderDialogs.createFolder.overlay) ||
    Boolean(folderDialogs.renameFolder.overlay) ||
    Boolean(folderDialogs.deleteFolder.overlay);
  const currentFolderStats = useMemo(
    () => (folder ? { total: items.length, captioned: query.captionedCount } : undefined),
    [folder, items.length, query.captionedCount],
  );

  return (
    <ThumbnailProvider
      paused={Boolean(gallery.selectedPath && (gallery.focusView || gallery.editExpanded))}
    >
      <GallerySelectionProvider
        selectionMode={gallery.selectionMode}
        inspectedPath={gallery.selectedPath}
        selectedPaths={gallery.selectedPaths}
        visibleSelectedPaths={gallery.visibleSelectedPaths}
        visibleSelectedCount={gallery.visibleSelectedCount}
        toggleSelectedPath={gallery.handleToggleSelectPath}
        extendSelectionTo={gallery.handleExtendSelectionTo}
        clearSelectedPaths={gallery.clearSelectedPaths}
        selectAllPaths={gallery.handleSelectAllPaths}
        invertSelectedPaths={gallery.handleInvertSelection}
        onDeleted={gallery.onGalleryItemsDeleted}
        onMoved={gallery.onGalleryItemsMoved}
        onCopied={gallery.onGalleryItemsCopied}
        runCardAction={cardActions.run}
        selectionStarred={stars.selectionStarred}
        onStarSelection={stars.starSelection}
        actions={selectionActions}
      >
        <VideoEditorContext value={editorLauncher}>
          <div className="app">
            <SidebarHost
              open={sidebar.open}
              overlay={sidebar.overlay}
              onHide={sidebar.hide}
              currentFolder={folder?.path}
              currentFolderStats={currentFolderStats}
              currentSubfolders={lib.subfolders}
              onNavigate={navigateTo}
              onCreateFolder={folderDialogs.createFolder.openDialog}
              onOpenSettings={settings.show}
              onOpenStarred={lib.openStarred}
              starredActive={starredView}
              onOpenVideoEditor={() => folder && openEditor({ kind: "new", path: folder.path })}
              videoEditorDisabled={!folder || folderNotFound}
              createDisabled={!folder || folderNotFound || folderDialogs.createFolder.busy}
            />

            <div className="app__body">
              {(folder || starredView) && (
                <TopBar
                  folder={folder}
                  folderNotFound={folderNotFound}
                  starredView={starredView}
                  refreshing={lib.refreshing}
                  sidebarOpen={sidebar.open}
                  onShowSidebar={sidebar.show}
                  activeTab={activeTab}
                  onSelectTab={(nextTab) => void selectTab(nextTab)}
                  fileCount={items.length}
                  reviewCount={reviewSummary.totalReviewCount}
                  reviewTotal={reviewSummary.folderReviewCount}
                  onNavigate={navigateTo}
                  onOpenQuickActions={quickAction.show}
                  automation={automation.actions}
                  onImportFiles={
                    folder && !folderNotFound
                      ? (files) => void folderDialogs.fileDrop.importFiles(files)
                      : undefined
                  }
                  onRenameFolder={folderIsEmpty ? folderDialogs.renameFolder.openDialog : undefined}
                  onDeleteFolder={folderIsEmpty ? folderDialogs.deleteFolder.openDialog : undefined}
                />
              )}

              <div
                className={classNames("app__view", inspectorDocked && "app__view--has-inspector")}
              >
                <div className="app__work">
                  {activeTab === "files" && (
                    <LibraryWorkspace
                      folder={folder}
                      folderNotFound={folderNotFound}
                      folderIsEmpty={folderIsEmpty}
                      starredView={starredView}
                      unavailableStarredCount={lib.unavailableStarredCount}
                      loading={loading}
                      error={lib.error}
                      subfolders={lib.subfolders}
                      items={items}
                      gallery={gallery}
                      fileDrop={folderDialogs.fileDrop}
                      createFolderBusy={folderDialogs.createFolder.busy}
                      onCreateFolder={folderDialogs.createFolder.openDialog}
                      onRenameFolder={folderDialogs.renameFolder.openDialog}
                      onDeleteFolder={folderDialogs.deleteFolder.openDialog}
                      onNavigate={navigateTo}
                      onOpenFocusItem={openFocusItem}
                      onOpenVideoProject={editorLauncher.openProject}
                      onResetAllFilters={handleResetAllFilters}
                      automationActions={automation.actions}
                    />
                  )}
                  {!starredView && folder && activeTab === "statistics" && (
                    <StatisticsWorkspace
                      folderPath={folder.path}
                      items={reviewSummary.orderedItems}
                      filteredItems={query.filteredItems}
                      onOpenFiles={() => void selectTab("files")}
                      onOpenReview={() => void selectTab("review")}
                      onOpenItem={(path) => setPendingOpen({ path, folder: folder.path })}
                    />
                  )}
                  {!starredView && folder && activeTab === "instructions" && (
                    <InstructionsWorkspace
                      folderPath={folder.path}
                      items={items}
                      doc={lib.instructionDoc ?? "sysprompt"}
                      onDocChange={(doc) => void selectTab("instructions", { doc, replace: true })}
                      onSaved={gallery.onInstructionsSaved}
                      onRequestJob={automation.requestStart}
                      transitionRef={transitionRef}
                    />
                  )}
                  {!starredView && folder && activeTab === "review" && (
                    <ReviewWorkspace
                      folderPath={folder.path}
                      loading={loading}
                      summary={reviewSummary}
                      queue={lib.reviewQueue}
                      focusPath={review.focusPath}
                      onConsumeFocusPath={review.consumeFocusPath}
                      onSelectQueue={(queue) => void selectTab("review", { queue, replace: true })}
                      onCaptionSaved={gallery.onCaptionSaved}
                      onItemsDeleted={gallery.onGalleryItemsDeleted}
                      onRefreshFolder={lib.refreshFolder}
                      onEditItem={handleEditReviewItem}
                      onRequestJob={automation.requestStart}
                      onGenerateFromWorkflow={automation.openEmbeddedGenerate}
                      transitionRef={transitionRef}
                      suspended={reviewSuspended}
                    />
                  )}
                </div>

                {showInspector && (
                  <LibraryInspector
                    itemDialog={itemDialog}
                    folderPath={folder?.path}
                    starredView={starredView}
                    hasCaptionBackup={folder?.has_caption_backup ?? false}
                    transitionRef={transitionRef}
                    suspended={editorRequest !== null || Boolean(automation.jobSheet)}
                    onCaptionSaved={gallery.onCaptionSaved}
                    onResolveIssue={review.resolveIssue}
                    onReviewCandidate={review.reviewCandidate}
                    onResolveDuplicate={review.resolveDuplicate}
                    onReviewQuality={review.reviewQuality}
                    onAutoCaptionItem={!starredView ? autoCaptionSingle : undefined}
                    onGenerateFromWorkflow={automation.openEmbeddedGenerate}
                    onShowcaseModel={
                      starredView
                        ? undefined
                        : () => automation.actions.onOpenJobSheet?.("comfy_showcase")
                    }
                    onToggleStar={stars.toggleStar}
                    onShowInFolder={starredView ? showInFolder : undefined}
                  />
                )}

                {editorRequest === null && (
                  <ActivityPanel
                    currentFolder={folder?.path}
                    onOpenFolder={navigateTo}
                    onOpenSettingsPage={settings.showPage}
                    currentActions={automation.actions}
                    inspectorOpen={inspectorDocked}
                    overlay={narrowActivity || activeTab === "review" || showInspector}
                  />
                )}
              </div>

              {(folder || starredView) && (
                <StatusBar
                  starredView={starredView}
                  totalFiles={items.length}
                  visibleFiles={query.filteredItems.length}
                  captionedCount={query.captionedCount}
                  subfolderCount={folder?.subfolder_count}
                  filtered={isFiltered}
                  onOpenActivity={openActivity}
                  onOpenSettingsPage={settings.showPage}
                />
              )}
            </div>

            <AppOverlays
              quickAction={quickAction}
              selectionActions={selectionActions.overlay}
              renameFile={cardActions.renameFile}
              sidecarSweep={review.sidecarSweep.overlay}
              settleAllCandidates={review.settleAllCandidates.overlay}
              jobStart={automation.jobStartConfirm}
              jobSheet={automation.jobSheet}
              workflows={automation.workflowOverlays}
              fileImport={folderDialogs.fileDrop.overlay}
              createFolder={folderDialogs.createFolder.overlay}
              renameFolder={folderDialogs.renameFolder.overlay}
              deleteFolder={folderDialogs.deleteFolder.overlay}
              settings={settings}
            />
            <OverlayHost />

            {editorRequest && (
              <ErrorBoundary
                title="The video editor ran into an error"
                description="The editor could not finish drawing this project. Saved changes remain on disk."
                resetLabel="Back to gallery"
                onReset={() => closeEditor()}
              >
                <Suspense fallback={null}>
                  <VideoEditorWorkspace
                    request={editorRequest}
                    items={items}
                    activity={{
                      button: <ActivityButton />,
                      panel: (leave: (then: () => void) => void) => (
                        <ActivityPanel
                          currentFolder={folder?.path}
                          onOpenFolder={(path) =>
                            leave(() => closeEditor(() => void navigateTo(path)))
                          }
                          overlay
                          dialogDepth={1}
                        />
                      ),
                    }}
                    onExit={() => closeEditor()}
                    onOpenInGallery={openExport}
                    onRelocate={editor.relocate}
                    onOpenProject={openProjectElsewhere}
                  />
                </Suspense>
              </ErrorBoundary>
            )}
          </div>
        </VideoEditorContext>
      </GallerySelectionProvider>
    </ThumbnailProvider>
  );
}
