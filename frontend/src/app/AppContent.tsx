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
import { ActivityButton } from "@/app/components/ActivityButton";
import { AppFolderContent } from "@/workspaces/library/AppFolderContent";
import { AppOverlays } from "@/app/components/AppOverlays";
import { StatusBar } from "@/app/components/StatusBar";
import { TopBar } from "@/app/components/TopBar";
import { WorkspaceSidebar } from "@/app/components/WorkspaceSidebar";
import { useAppWorkspace } from "@/app/hooks/useAppWorkspace";
import { useReviewEditReturn } from "@/app/hooks/useReviewEditReturn";
import { useSidebarState } from "@/app/hooks/useSidebarState";
import { folderKey, foldersMatch, parentFolderPath } from "@/shared/lib/folderPath";
import { FolderReviewView } from "@/workspaces/review/FolderReviewView";
import { GallerySelectionControls } from "@/features/gallery/GallerySelectionControls";
import { GallerySnowfall } from "@/features/gallery/GallerySnowfall";
import { Toolbar } from "@/features/gallery/Toolbar";
import { GallerySelectionProvider } from "@/features/gallery/GallerySelectionContext";
import { ThumbnailProvider } from "@/entities/asset/thumbnails/ThumbnailProvider";
import { useGalleryCardActions } from "@/features/gallery/hooks/useGalleryCardActions";
import { usePictureSize } from "@/features/gallery/hooks/usePictureSize";
import type { GalleryScrollHandle } from "@/features/gallery/lib/galleryScrollHandle";
import { galleryItemToStripTick } from "@/features/gallery/lib/stripTick";
import { ActivityPanel } from "@/features/activity/ActivityPanel";
import { useActivityPanelStore } from "@/entities/operation/activityPanelStore";
import { useExternalJobs } from "@/entities/operation/externalJobsQuery";
import { useLiveJobs } from "@/entities/operation/jobQueries";
import { useJobOutcomeNotificationActions } from "@/features/activity/useJobOutcomeNotificationActions";
import { useJobUndoNotifications } from "@/features/activity/useJobUndoNotifications";
import { anvilBuddyWork } from "@/features/activity/anvilBuddyWork";
import { isActiveJobStatus } from "@/entities/operation/jobs";
import { VideoEditorContext } from "@/entities/project/VideoEditorContext";
import { useExportNotifications } from "@/workspaces/timeline/hooks/useExportNotifications";
import { useVideoEditorRoute } from "@/workspaces/timeline/hooks/useVideoEditorRoute";
import { VIDEO_PROJECTS_QUERY_KEY } from "@/entities/project/useVideoProjectList";
import { DEFAULT_STARRED_SORT } from "@/shared/constants";
import { useMediaQuery } from "@/shared/hooks/useMediaQuery";
import { classNames } from "@/shared/lib/classNames";
import { useUiSettings, useUpdateUiSettings } from "@/entities/preferences/uiPreferences";
import type { GalleryItem } from "@/shared/types";
import { ErrorBoundary } from "@/shared/ui/ErrorBoundary";
import { OverlayHost } from "@/shared/overlays/OverlayHost";
import { useHasOpenOverlay } from "@/shared/overlays/overlayStore";
import { Strip } from "@/shared/ui/Strip";

const GalleryItemDialog = lazy(() =>
  import("@/workspaces/library/GalleryItemDialog").then((module) => ({
    default: module.GalleryItemDialog,
  })),
);
const FolderStatisticsView = lazy(() =>
  import("@/workspaces/statistics/FolderStatisticsView").then((module) => ({
    default: module.FolderStatisticsView,
  })),
);
const FolderInstructionsView = lazy(() =>
  import("@/workspaces/instructions/FolderInstructionsView").then((module) => ({
    default: module.FolderInstructionsView,
  })),
);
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
  const {
    mainRef,
    transitionRef,
    requestTransition,
    sidebarToggleRef,
    openVideoEditorRef,
    starredView,
    tab,
    reviewQueue,
    instructionDoc,
    selectTab,
    unavailableStarredCount,
    openStarred,
    stars,
    folder,
    folderIsEmpty,
    loading,
    refreshing,
    error,
    folderNotFound,
    subfolders,
    items,
    orderedItems,
    reviewItems,
    reviewPaths,
    reviewScope,
    reviewCounts,
    reviewFocusPath,
    focusReviewOn,
    consumeReviewFocusPath,
    resolveGalleryItemIssue,
    reviewGalleryItemCandidate,
    resolveGalleryItemDuplicate,
    reviewGalleryItemQuality,
    refreshFolder,
    totalReviewCount,
    folderReviewCount,
    navigateTo,
    showFolderUnderEditor,
    createFolder,
    renameFolder,
    deleteFolder,
    fileDrop,
    gallery,
    selectionActions,
    automation,
    quickAction,
    settings,
    sidecarSweep,
    settleAllCandidates,
  } = useAppWorkspace();

  const sidebar = useSidebarState();
  const narrowActivity = useMediaQuery("(max-width: 979px)");
  const { galleryCards, gallerySnowfall } = useUiSettings();
  const updateUiSettings = useUpdateUiSettings();
  const { pictureSize, setPictureSize } = usePictureSize();
  const galleryScrollRef = useRef<GalleryScrollHandle>(null);
  const emptyImportInputRef = useRef<HTMLInputElement>(null);
  const [viewportRange, setViewportRange] = useState<readonly [number, number]>([0, 0]);

  const {
    query,
    selectionMode,
    selectedPaths,
    visibleSelectedPaths,
    visibleSelectedCount,
    handleToggleSelectPath,
    handleExtendSelectionTo,
    clearSelectedPaths,
    handleSelectAllPaths,
    handleInvertSelection,
    openGalleryItem,
    onGalleryItemsDeleted,
    onGalleryItemsMoved,
    onGalleryItemsCopied,
  } = gallery;

  const queryClient = useQueryClient();
  // Leaving the editor re-reads drafts so freshly saved or renamed projects appear promptly.
  const editor = useVideoEditorRoute(
    useCallback(() => {
      void queryClient.invalidateQueries({ queryKey: VIDEO_PROJECTS_QUERY_KEY });
    }, [queryClient]),
  );
  const editorRequest = editor.request;
  // A file to open once its folder is shown: a fresh export, or a starred file's own folder.
  const [pendingOpen, setPendingOpen] = useState<{ path: string; folder: string } | null>(null);
  const { open: openEditor, close: closeEditor } = editor;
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
    onResolveIssue: resolveGalleryItemIssue,
    onReviewCandidate: reviewGalleryItemCandidate,
    onResolveDuplicate: resolveGalleryItemDuplicate,
    onReviewQuality: reviewGalleryItemQuality,
    onRenamed: gallery.onGalleryItemRenamed,
    onToggleStar: stars.toggleStar,
  });
  const { switchTo: switchEditor } = editor;
  const openProjectElsewhere = useCallback(
    (path: string) =>
      switchEditor({ kind: "project", path }, () => showFolderUnderEditor(parentFolderPath(path))),
    [showFolderUnderEditor, switchEditor],
  );

  const { openGalleryItem: openItem, itemDialog } = gallery;
  const { onFocusViewChange } = itemDialog;
  const openFocusItem = useCallback(
    (path: string) => {
      onFocusViewChange(true);
      openItem(path);
    },
    [onFocusViewChange, openItem],
  );

  useEffect(() => {
    if (!pendingOpen) return;
    const arrived = !loading && foldersMatch(folder?.path, pendingOpen.folder);
    const key = folderKey(pendingOpen.path);
    const target = arrived && query.filteredItems.find((item) => folderKey(item.file.path) === key);
    if (target) {
      // Opening may start a workspace transition, so it waits for the commit.
      // oxlint-disable-next-line react-hooks/set-state-in-effect -- paired with the open
      setPendingOpen(null);
      openItem(target.file.path);
      return;
    }
    const timer = window.setTimeout(() => setPendingOpen(null), OPEN_EXPORT_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [folder?.path, loading, openItem, pendingOpen, query.filteredItems]);

  const openExport = useCallback(
    (path: string) => {
      closeEditor(() => {
        const target = parentFolderPath(path);
        if (!foldersMatch(folder?.path, target)) void navigateTo(target);
        setPendingOpen({ path, folder: target });
      });
    },
    [closeEditor, folder, navigateTo],
  );
  const editorActivity = {
    button: <ActivityButton />,
    panel: (leave: (then: () => void) => void) => (
      <ActivityPanel
        currentFolder={folder?.path}
        onOpenFolder={(path) => leave(() => closeEditor(() => void navigateTo(path)))}
        overlay
        dialogDepth={1}
      />
    ),
  };
  const showInFolder = useCallback(
    (item: GalleryItem) => {
      const target = parentFolderPath(item.file.path);
      void navigateTo(target);
      setPendingOpen({ path: item.file.path, folder: target });
    },
    [navigateTo],
  );
  const itemFolder =
    starredView && gallery.selectedPath ? parentFolderPath(gallery.selectedPath) : folder?.path;
  useExportNotifications(editorRequest === null ? openExport : null);
  useJobUndoNotifications();
  const showJob = useActivityPanelStore((state) => state.showJob);
  const openActivity = useActivityPanelStore((state) => state.openActivity);
  useJobOutcomeNotificationActions({
    currentFolder: folder?.path,
    actions: automation.actions,
    showJob,
  });

  const activeTab = starredView ? "files" : tab;
  const showFilesView = activeTab === "files";
  const showInspector =
    showFilesView && Boolean(gallery.itemDialog.selectedPath) && gallery.itemDialog.index >= 0;
  const inspectorDocked = showInspector && !gallery.focusView && !gallery.editExpanded;
  const activityOverlay = narrowActivity || activeTab === "review" || showInspector;

  const router = useRouter();
  const handleEditReviewItem = useReviewEditReturn({
    tab: activeTab,
    editing: gallery.editExpanded,
    items,
    selectTab,
    openGalleryItem,
    closeGalleryItem: gallery.closeGalleryItem,
    focusReviewOn,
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
    Boolean(fileDrop.overlay) ||
    Boolean(createFolder.overlay) ||
    Boolean(renameFolder.overlay) ||
    Boolean(deleteFolder.overlay);

  const currentFolderStats = useMemo(
    () => (folder ? { total: items.length, captioned: query.captionedCount } : undefined),
    [folder, items.length, query.captionedCount],
  );

  const isFiltered = query.hasActiveSearch || query.hasActiveFilters;
  const showFolderOverview =
    !starredView &&
    Boolean(folder) &&
    !folderNotFound &&
    !loading &&
    !error &&
    items.length === 0 &&
    gallery.models.length === 0 &&
    subfolders.length > 0 &&
    !query.hasActiveSearch &&
    !query.hasActiveFilters;

  const inspectedFilteredIndex = useMemo(() => {
    if (!gallery.selectedPath) return null;
    const found = query.filteredItems.findIndex(
      (entry) => entry.file.path === gallery.selectedPath,
    );
    return found >= 0 ? found : null;
  }, [gallery.selectedPath, query.filteredItems]);

  const handleStripSeek = useCallback((index: number) => {
    galleryScrollRef.current?.scrollToIndex(index);
  }, []);

  const handleResetAllFilters = useCallback(() => {
    query.resetFilters();
    if (query.hasActiveSearch) query.setSearchQuery("");
  }, [query]);

  // Statistics cover the whole folder, so a pick shows its own files, not those of a filter in use.
  const showStatsPick = (applyPick: () => void) => {
    handleResetAllFilters();
    applyPick();
    void selectTab("files");
  };
  const openStatsItem = (path: string) => {
    if (!folder) return;
    if (!query.filteredItems.some((item) => item.file.path === path)) handleResetAllFilters();
    void selectTab("files");
    setPendingOpen({ path, folder: folder.path });
  };

  const showAllForReview = useCallback(() => {
    clearSelectedPaths();
    handleResetAllFilters();
  }, [clearSelectedPaths, handleResetAllFilters]);

  const handleAutoCaptionSingle = useCallback(
    (item: GalleryItem) => {
      automation.requestStart("auto_caption", [item.file.path], "selected");
    },
    [automation],
  );

  const handleVisibleRangeChange = useCallback((next: readonly [number, number]) => {
    setViewportRange((current) =>
      current[0] === next[0] && current[1] === next[1] ? current : next,
    );
  }, []);

  return (
    <ThumbnailProvider
      paused={Boolean(gallery.selectedPath && (gallery.focusView || gallery.editExpanded))}
    >
      <GallerySelectionProvider
        selectionMode={selectionMode}
        inspectedPath={gallery.selectedPath}
        selectedPaths={selectedPaths}
        visibleSelectedPaths={visibleSelectedPaths}
        visibleSelectedCount={visibleSelectedCount}
        toggleSelectedPath={handleToggleSelectPath}
        extendSelectionTo={handleExtendSelectionTo}
        clearSelectedPaths={clearSelectedPaths}
        selectAllPaths={handleSelectAllPaths}
        invertSelectedPaths={handleInvertSelection}
        onDeleted={onGalleryItemsDeleted}
        onMoved={onGalleryItemsMoved}
        onCopied={onGalleryItemsCopied}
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
              currentSubfolders={subfolders}
              onNavigate={navigateTo}
              onCreateFolder={createFolder.openDialog}
              onOpenSettings={settings.show}
              onOpenStarred={openStarred}
              starredActive={starredView}
              onOpenVideoEditor={() => folder && openEditor({ kind: "new", path: folder.path })}
              videoEditorDisabled={!folder || folderNotFound}
              createDisabled={!folder || folderNotFound || createFolder.busy}
            />

            <div className="app__body">
              {(folder || starredView) && (
                <TopBar
                  folder={folder}
                  folderNotFound={folderNotFound}
                  starredView={starredView}
                  refreshing={refreshing}
                  sidebarOpen={sidebar.open}
                  onShowSidebar={sidebar.show}
                  activeTab={activeTab}
                  onSelectTab={(nextTab) => void selectTab(nextTab)}
                  fileCount={items.length}
                  reviewCount={totalReviewCount}
                  reviewTotal={folderReviewCount}
                  onNavigate={navigateTo}
                  onOpenQuickActions={quickAction.show}
                  automation={automation.actions}
                  onImportFiles={
                    folder && !folderNotFound
                      ? (files) => void fileDrop.importFiles(files)
                      : undefined
                  }
                  onRenameFolder={folderIsEmpty ? renameFolder.openDialog : undefined}
                  onDeleteFolder={folderIsEmpty ? deleteFolder.openDialog : undefined}
                />
              )}

              <div
                className={classNames("app__view", inspectorDocked && "app__view--has-inspector")}
              >
                <div className="app__work">
                  {showFilesView && (
                    <div className="files">
                      {(folder || starredView) && !showFolderOverview && (
                        <>
                          <div className="files-toolbar">
                            <Toolbar
                              searchQuery={query.searchQuery}
                              searchRegex={query.searchRegex}
                              sort={query.sort}
                              defaultSort={starredView ? DEFAULT_STARRED_SORT : undefined}
                              filter={query.filter}
                              filterCounts={query.filterCounts}
                              mediaTypeFilter={query.mediaTypeFilter}
                              mediaTypeFilterCounts={query.mediaTypeFilterCounts}
                              fileFilter={query.fileFilter}
                              fileFilterCounts={query.fileFilterCounts}
                              sizeFilter={query.sizeFilter}
                              aspectFilter={query.aspectFilter}
                              extensionFilter={query.extensionFilter}
                              filteredCount={query.filteredItems.length}
                              displayMode={gallery.displayMode}
                              onDisplayModeChange={gallery.setDisplayMode}
                              badges={galleryCards.badges}
                              onBadgesChange={(badges) =>
                                updateUiSettings({ galleryCards: { ...galleryCards, badges } })
                              }
                              pictureSize={pictureSize}
                              onPictureSizeChange={setPictureSize}
                              onSearchQueryChange={query.setSearchQuery}
                              onSearchRegexChange={query.setSearchRegex}
                              onSortChange={query.setSort}
                              onFilterChange={query.setFilter}
                              onMediaTypeFilterChange={query.setMediaTypeFilter}
                              onFileFilterChange={query.setFileFilter}
                              onSizeFilterChange={query.setSizeFilter}
                              onAspectFilterChange={query.setAspectFilter}
                              onExtensionFilterChange={query.setExtensionFilter}
                              onRangeChange={query.setRange}
                              onResetFilters={query.resetFilters}
                              rangeControls={{
                                ranges: query.ranges,
                                onRangesChange: query.setRanges,
                                rangeBaseItems: query.rangeBaseItems,
                              }}
                            />
                          </div>
                          <div className="files-stripbar">
                            <Strip
                              items={query.filteredItems}
                              tick={galleryItemToStripTick}
                              windowRange={
                                query.filteredItems.length > 0 ? viewportRange : undefined
                              }
                              activeIndex={inspectedFilteredIndex}
                              height={26}
                              label="Files in gallery order. Height is caption length, color is state."
                              onSeek={handleStripSeek}
                            />
                          </div>
                        </>
                      )}

                      <main ref={mainRef} className="main files__scroller">
                        {gallerySnowfall && <GallerySnowfall />}
                        <div className="main__inner">
                          <AppFolderContent
                            error={error}
                            loading={loading}
                            folder={folder}
                            starred={starredView}
                            unavailableStarredCount={unavailableStarredCount}
                            subfolders={subfolders}
                            onNavigate={navigateTo}
                            onCreateFolder={
                              folder && !folderNotFound && !createFolder.busy
                                ? createFolder.openDialog
                                : undefined
                            }
                            onRenameFolder={folderIsEmpty ? renameFolder.openDialog : undefined}
                            onDeleteFolder={folderIsEmpty ? deleteFolder.openDialog : undefined}
                            onImportFiles={
                              folder && !folderNotFound
                                ? () => emptyImportInputRef.current?.click()
                                : undefined
                            }
                            onGenerateComfy={
                              !starredView && folder && !folderNotFound
                                ? () => automation.actions.onRequestStart("comfy_run")
                                : undefined
                            }
                            items={items}
                            filteredItems={query.filteredItems}
                            models={gallery.models}
                            filteredModels={gallery.filteredModels}
                            filterEmptyState={query.filterEmptyState}
                            onResetFilters={isFiltered ? handleResetAllFilters : undefined}
                            onOpenGalleryItem={openGalleryItem}
                            onOpenFocusItem={openFocusItem}
                            onOpenVideoProject={editorLauncher.openProject}
                            searchQuery={query.searchQuery}
                            displayMode={gallery.displayMode}
                            pictureSize={pictureSize}
                            scrollHandleRef={galleryScrollRef}
                            onVisibleRangeChange={handleVisibleRangeChange}
                            fileDrop={fileDrop.dropZone}
                            showFolderOverview={showFolderOverview}
                          />
                        </div>
                      </main>

                      {(folder || starredView) && !showFolderOverview && (
                        <GallerySelectionControls
                          totalCount={query.filteredItems.length}
                          automation={!starredView ? automation.actions : undefined}
                        />
                      )}

                      {folder && !folderNotFound && (
                        <input
                          ref={emptyImportInputRef}
                          type="file"
                          multiple
                          hidden
                          tabIndex={-1}
                          onChange={(event) => {
                            const files = event.target.files ? Array.from(event.target.files) : [];
                            event.target.value = "";
                            if (files.length > 0) void fileDrop.importFiles(files);
                          }}
                        />
                      )}
                    </div>
                  )}

                  {!starredView && folder && activeTab === "statistics" && (
                    <Suspense fallback={null}>
                      <FolderStatisticsView
                        items={orderedItems}
                        onOpenItem={openStatsItem}
                        onShowUncaptioned={() =>
                          showStatsPick(() => query.setFilter("uncaptioned"))
                        }
                        onOpenReview={() => void selectTab("review")}
                        onSearchWord={(word) => showStatsPick(() => query.setSearchQuery(word))}
                        onFilterRange={(axis, range) =>
                          showStatsPick(() => query.setRange(axis, range))
                        }
                        onFilterSize={(size) => showStatsPick(() => query.setSizeFilter(size))}
                        onFilterAspect={(label) =>
                          showStatsPick(() => query.setAspectFilter(label))
                        }
                        onFilterExtension={(extension) =>
                          showStatsPick(() => query.setExtensionFilter(extension))
                        }
                      />
                    </Suspense>
                  )}

                  {!starredView && folder && activeTab === "instructions" && (
                    <Suspense fallback={null}>
                      <FolderInstructionsView
                        key={folder.path}
                        folderPath={folder.path}
                        items={items}
                        doc={instructionDoc ?? "sysprompt"}
                        onDocChange={(doc) =>
                          void selectTab("instructions", { doc, replace: true })
                        }
                        onSaved={gallery.onInstructionsSaved}
                        onRequestJob={automation.requestStart}
                        transitionRef={transitionRef}
                      />
                    </Suspense>
                  )}

                  {!starredView && folder && activeTab === "review" && (
                    <FolderReviewView
                      folderPath={folder.path}
                      loading={loading}
                      allItems={orderedItems}
                      items={reviewItems}
                      reviewPaths={reviewPaths}
                      queue={reviewQueue}
                      focusPath={reviewFocusPath}
                      onConsumeFocusPath={consumeReviewFocusPath}
                      onSelectQueue={(queue) => void selectTab("review", { queue, replace: true })}
                      scope={reviewScope}
                      folderCount={folderReviewCount}
                      onShowAll={showAllForReview}
                      counts={reviewCounts}
                      onCaptionSaved={gallery.onCaptionSaved}
                      onItemsDeleted={gallery.onGalleryItemsDeleted}
                      onRefreshFolder={refreshFolder}
                      onEditItem={handleEditReviewItem}
                      onRequestJob={automation.requestStart}
                      onGenerateFromWorkflow={automation.openEmbeddedGenerate}
                      transitionRef={transitionRef}
                      suspended={reviewSuspended}
                    />
                  )}
                </div>

                {showInspector && (
                  <Suspense fallback={null}>
                    <GalleryItemDialog
                      {...gallery.itemDialog}
                      onResolveIssue={resolveGalleryItemIssue}
                      hasCaptionBackup={folder?.has_caption_backup ?? false}
                      transitionRef={transitionRef}
                      onReviewCandidate={reviewGalleryItemCandidate}
                      onResolveDuplicate={resolveGalleryItemDuplicate}
                      onReviewQuality={reviewGalleryItemQuality}
                      onAutoCaptionItem={!starredView ? handleAutoCaptionSingle : undefined}
                      suspended={editorRequest !== null || Boolean(automation.jobSheet)}
                      onGenerateFromWorkflow={automation.openEmbeddedGenerate}
                      onShowcaseModel={
                        starredView
                          ? undefined
                          : () => automation.actions.onOpenJobSheet?.("comfy_showcase")
                      }
                      onToggleStar={stars.toggleStar}
                      onShowInFolder={starredView ? showInFolder : undefined}
                      currentFolder={itemFolder}
                      onCaptionSaved={gallery.onCaptionSaved}
                      selected={selectedPaths.has(gallery.itemDialog.selectedPath!)}
                      selecting={selectedPaths.size > 0}
                      onToggleSelect={handleToggleSelectPath}
                    />
                  </Suspense>
                )}

                {/* The open editor covers this one and shows its own. */}
                {editorRequest === null && (
                  <ActivityPanel
                    currentFolder={folder?.path}
                    onOpenFolder={navigateTo}
                    onOpenSettingsPage={settings.showPage}
                    currentActions={automation.actions}
                    inspectorOpen={inspectorDocked}
                    overlay={activityOverlay}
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
              sidecarSweep={sidecarSweep.overlay}
              settleAllCandidates={settleAllCandidates.overlay}
              jobStart={automation.jobStartConfirm}
              jobSheet={automation.jobSheet}
              workflows={automation.workflowOverlays}
              fileImport={fileDrop.overlay}
              createFolder={createFolder.overlay}
              renameFolder={renameFolder.overlay}
              deleteFolder={deleteFolder.overlay}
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
                    activity={editorActivity}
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
