import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useInsertionEffect,
  useMemo,
  useState,
  type ComponentProps,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AppFolderContent } from "@/app/components/AppFolderContent";
import { AppOverlays } from "@/app/components/AppOverlays";
import { StatusBar } from "@/app/components/StatusBar";
import { TopBar } from "@/app/components/TopBar";
import { WorkspaceSidebar } from "@/app/components/WorkspaceSidebar";
import { useAppWorkspace } from "@/app/hooks/useAppWorkspace";
import { useSidebarState } from "@/app/hooks/useSidebarState";
import { FolderNoteBanner } from "@/features/folder/components/FolderNoteBanner";
import type { ReviewQueueId } from "@/features/folder/lib/folderHistory";
import { folderKey, foldersMatch, parentFolderPath } from "@/features/folder/lib/folderPath";
import { ActiveFilters } from "@/features/gallery/components/ActiveFilters";
import { FolderReviewView } from "@/features/gallery/components/FolderReviewView";
import { Toolbar } from "@/features/gallery/components/Toolbar";
import { GallerySelectionProvider } from "@/features/gallery/context/GallerySelectionContext";
import { ThumbnailProvider } from "@/features/gallery/context/ThumbnailProvider";
import { useGalleryCardActions } from "@/features/gallery/hooks/useGalleryCardActions";
import { ActivityPanel } from "@/features/jobs/components/ActivityPanel";
import { useJobsActions } from "@/features/jobs/context/jobsActions";
import { useJobs } from "@/features/jobs/context/JobsContext";
import { useJobOutcomeNotificationActions } from "@/features/jobs/hooks/useJobOutcomeNotificationActions";
import { useJobUndoNotifications } from "@/features/jobs/hooks/useJobUndoNotifications";
import { isActiveJobStatus } from "@/features/jobs/lib/jobs";
import { VideoEditorContext } from "@/features/videoEditor/context/VideoEditorContext";
import { useExportNotifications } from "@/features/videoEditor/hooks/useExportNotifications";
import { useVideoEditorRoute } from "@/features/videoEditor/hooks/useVideoEditorRoute";
import { VIDEO_PROJECTS_QUERY_KEY } from "@/features/videoEditor/hooks/useVideoProjectList";
import { DEFAULT_STARRED_SORT } from "@/shared/constants";
import { useGlobalShortcut } from "@/shared/hooks/useGlobalShortcut";
import { useMediaQuery } from "@/shared/hooks/useMediaQuery";
import { classNames } from "@/shared/lib/classNames";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import type { GalleryItem } from "@/shared/types";
import { ErrorBoundary } from "@/shared/ui/ErrorBoundary";

const GalleryItemDialog = lazy(() =>
  import("@/features/gallery/components/GalleryItemDialog").then((module) => ({
    default: module.GalleryItemDialog,
  })),
);
const FolderStatisticsView = lazy(() =>
  import("@/features/gallery/components/FolderStatisticsView").then((module) => ({
    default: module.FolderStatisticsView,
  })),
);
const FolderInstructionsView = lazy(() =>
  import("@/features/gallery/components/FolderInstructionsView").then((module) => ({
    default: module.FolderInstructionsView,
  })),
);
const VideoEditorWorkspace = lazy(() =>
  import("@/features/videoEditor/components/VideoEditorWorkspace").then((module) => ({
    default: module.VideoEditorWorkspace,
  })),
);

/** How long an exported video may take to show up in the listing before the open gives up. */
const OPEN_EXPORT_TIMEOUT_MS = 15_000;

/** Subscribes to live job status in isolation so SSE ticks do not re-render the gallery. */
function SidebarHost(props: Omit<ComponentProps<typeof WorkspaceSidebar>, "activeJobFolders">) {
  const { jobs } = useJobs();
  const activeJobFolders = useMemo(
    () => jobs.filter((job) => isActiveJobStatus(job.status)).map((job) => job.folder),
    [jobs],
  );
  return <WorkspaceSidebar {...props} activeJobFolders={activeJobFolders} />;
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
    filteredSubfolders,
    items,
    reviewItems,
    reviewScope,
    reviewCounts,
    totalReviewCount,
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
    shortcuts,
    duplicateResolver,
    qualityReview,
    candidateReview,
    sidecarSweep,
    settleAllCandidates,
  } = useAppWorkspace();

  const sidebar = useSidebarState();
  const narrowActivity = useMediaQuery("(max-width: 979px)");

  const {
    query,
    selectionMode,
    selectedPaths,
    visibleSelectedPaths,
    visibleSelectedCount,
    enterSelectionMode,
    exitSelectionMode,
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
  // Drafts are not part of the folder's fingerprint, so leaving the editor re-reads them.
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
    sidebarToggleRef.current = sidebar.toggle;
    openVideoEditorRef.current = folder
      ? () => openEditor({ kind: "new", path: folder.path })
      : null;
  });
  useGlobalShortcut(SHORTCUTS.toggleSidebar, sidebar.toggle, { enabled: editorRequest === null });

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
    onResolveIssue: gallery.onResolveGalleryItemIssue,
    onReviewCandidate: candidateReview.reviewGalleryItemCandidate,
    onResolveDuplicate: duplicateResolver.resolveGalleryItemDuplicate,
    onReviewQuality: qualityReview.reviewGalleryItemQuality,
    onRenamed: gallery.onGalleryItemRenamed,
    onToggleStar: stars.toggleStar,
  });
  // History as the gallery's own way in, its folder under the editor, so Back lands there.
  const { switchTo: switchEditor } = editor;
  const openProjectElsewhere = useCallback(
    (path: string) =>
      switchEditor({ kind: "project", path }, () => showFolderUnderEditor(parentFolderPath(path))),
    [showFolderUnderEditor, switchEditor],
  );

  // An export lands in the listing once the folder watcher reports it; open it then.
  const { openGalleryItem: openItem } = gallery;
  useEffect(() => {
    if (!pendingOpen) return;
    const arrived = !loading && foldersMatch(folder?.path, pendingOpen.folder);
    const key = folderKey(pendingOpen.path);
    const target = arrived && query.filteredItems.find((item) => folderKey(item.path) === key);
    if (target) {
      // Opening may start a workspace transition, so it waits for the commit.
      // oxlint-disable-next-line react-hooks/set-state-in-effect -- paired with the open
      setPendingOpen(null);
      openItem(target.path);
      return;
    }
    const timer = window.setTimeout(() => setPendingOpen(null), OPEN_EXPORT_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [folder?.path, loading, openItem, pendingOpen, query.filteredItems]);

  // The folder change waits until the editor's entry is gone, or the folder's URL would keep it.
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
  const showInFolder = useCallback(
    (item: { path: string }) => {
      const target = parentFolderPath(item.path);
      void navigateTo(target);
      setPendingOpen({ path: item.path, folder: target });
    },
    [navigateTo],
  );
  const itemFolder =
    starredView && gallery.selectedPath ? parentFolderPath(gallery.selectedPath) : folder?.path;
  useExportNotifications(editorRequest === null ? openExport : null);
  // After Undo, which a toast offers first: providers answer in the order they registered.
  useJobUndoNotifications();
  const { showJob, openActivity } = useJobsActions();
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

  const openStatsItem = useCallback(
    (path: string) => {
      void selectTab("files").then(() => {
        openGalleryItem(path);
      });
    },
    [openGalleryItem, selectTab],
  );

  const startReviewQueue = useCallback(
    (queue: ReviewQueueId) => {
      if (queue === "issues") automation.actions.onResolveIssues?.();
      else if (queue === "quality") automation.actions.onReviewQuality?.();
      else if (queue === "duplicates") automation.actions.onResolveDuplicates?.();
      else automation.actions.onReviewCandidates?.();
    },
    [automation.actions],
  );

  const openItemInReviewQueue = useCallback(
    (queue: ReviewQueueId, item: GalleryItem) => {
      if (queue === "issues") gallery.onResolveGalleryItemIssue(item);
      else if (queue === "quality") qualityReview.reviewGalleryItemQuality(item);
      else if (queue === "duplicates") duplicateResolver.resolveGalleryItemDuplicate(item);
      else candidateReview.reviewGalleryItemCandidate(item);
    },
    [candidateReview, duplicateResolver, gallery, qualityReview],
  );

  const currentFolderStats = useMemo(
    () => (folder ? { total: items.length, captioned: query.captionedCount } : undefined),
    [folder, items.length, query.captionedCount],
  );

  const isFiltered = query.hasActiveSearch || query.hasActiveFilters;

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
        enterSelectionMode={enterSelectionMode}
        exitSelectionMode={exitSelectionMode}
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
                    <>
                      {(folder || starredView) && (
                        <div className="files-toolbar">
                          <Toolbar
                            showChrome={false}
                            subfolderCount={folder?.subfolder_count}
                            fileCount={items.length}
                            captionedCount={query.captionedCount}
                            issueCount={gallery.issueCount}
                            statsLoading={loading && !refreshing}
                            searchQuery={query.searchQuery}
                            searchRegex={query.searchRegex}
                            searchNames={query.searchNames}
                            sort={query.sort}
                            defaultSort={starredView ? DEFAULT_STARRED_SORT : undefined}
                            filter={query.filter}
                            filterCounts={query.filterCounts}
                            mediaTypeFilter={query.mediaTypeFilter}
                            mediaTypeFilterCounts={query.mediaTypeFilterCounts}
                            fileFilter={query.fileFilter}
                            fileFilterCounts={query.fileFilterCounts}
                            onSearchQueryChange={query.setSearchQuery}
                            onSearchRegexChange={query.setSearchRegex}
                            onSearchNamesChange={query.setSearchNames}
                            onSortChange={query.setSort}
                            onFilterChange={query.setFilter}
                            onMediaTypeFilterChange={query.setMediaTypeFilter}
                            onFileFilterChange={query.setFileFilter}
                            rangeControls={{
                              ranges: query.ranges,
                              onRangesChange: query.setRanges,
                              rangeBaseItems: query.rangeBaseItems,
                            }}
                          />
                        </div>
                      )}

                      {folder?.note && !folderNotFound && (
                        <div className="main-note">
                          <FolderNoteBanner folderPath={folder.path} note={folder.note} />
                        </div>
                      )}

                      <main ref={mainRef} className="main">
                        <div className="main__inner">
                          <AppFolderContent
                            error={error}
                            loading={loading}
                            folder={folder}
                            starred={starredView}
                            unavailableStarredCount={unavailableStarredCount}
                            subfolders={subfolders}
                            filteredSubfolders={filteredSubfolders}
                            onNavigate={navigateTo}
                            onRenameFolder={renameFolder.openDialog}
                            onDeleteFolder={deleteFolder.openDialog}
                            items={items}
                            filteredItems={query.filteredItems}
                            models={gallery.models}
                            filteredModels={gallery.filteredModels}
                            filterEmptyState={query.filterEmptyState}
                            onOpenGalleryItem={openGalleryItem}
                            onOpenVideoProject={editorLauncher.openProject}
                            searchQuery={query.searchQuery}
                            displayMode={gallery.displayMode}
                            onDisplayModeChange={gallery.setDisplayMode}
                            activeFilters={
                              <ActiveFilters
                                filter={query.filter}
                                mediaTypeFilter={query.mediaTypeFilter}
                                fileFilter={query.fileFilter}
                                aspectFilter={query.aspectFilter}
                                extensionFilter={query.extensionFilter}
                                ranges={query.ranges}
                                onFilterChange={query.setFilter}
                                onMediaTypeFilterChange={query.setMediaTypeFilter}
                                onFileFilterChange={query.setFileFilter}
                                onAspectFilterChange={query.setAspectFilter}
                                onExtensionFilterChange={query.setExtensionFilter}
                                onRangeChange={query.setRange}
                                onClearFilters={query.resetFilters}
                              />
                            }
                            fileDrop={fileDrop.dropZone}
                          />
                        </div>
                      </main>
                    </>
                  )}

                  {!starredView && folder && activeTab === "statistics" && (
                    <Suspense fallback={null}>
                      <FolderStatisticsView
                        items={items}
                        onOpenItem={openStatsItem}
                        onShowUncaptioned={() => {
                          query.setFilter("uncaptioned");
                          void selectTab("files");
                        }}
                        onOpenReview={() => void selectTab("review")}
                        onSearchWord={(word) => {
                          query.setSearchNames(false);
                          query.setSearchQuery(word);
                          void selectTab("files");
                        }}
                        onFilterRange={(axis, range) => {
                          query.setRange(axis, range);
                          void selectTab("files");
                        }}
                        onFilterAspect={(label) => {
                          query.setAspectFilter(label);
                          void selectTab("files");
                        }}
                        onFilterExtension={(extension) => {
                          query.setExtensionFilter(extension);
                          void selectTab("files");
                        }}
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
                        onSaved={gallery.instructions.onSaved}
                        onRequestJob={automation.requestStart}
                        transitionRef={transitionRef}
                      />
                    </Suspense>
                  )}

                  {!starredView && folder && activeTab === "review" && (
                    <FolderReviewView
                      items={reviewItems}
                      queue={reviewQueue}
                      onSelectQueue={(queue) => void selectTab("review", { queue, replace: true })}
                      scope={reviewScope}
                      counts={reviewCounts}
                      onStartQueue={startReviewQueue}
                      onOpenItemInQueue={openItemInReviewQueue}
                      onRequestJob={automation.requestStart}
                    />
                  )}
                </div>

                {showInspector && (
                  <Suspense fallback={null}>
                    <GalleryItemDialog
                      {...gallery.itemDialog}
                      hasCaptionBackup={folder?.has_caption_backup ?? false}
                      transitionRef={transitionRef}
                      onReviewCandidate={candidateReview.reviewGalleryItemCandidate}
                      onResolveDuplicate={duplicateResolver.resolveGalleryItemDuplicate}
                      onReviewQuality={qualityReview.reviewGalleryItemQuality}
                      suspended={
                        gallery.instructions.open ||
                        editorRequest !== null ||
                        automation.dialogs.comfyRun.open
                      }
                      onGenerateFromWorkflow={automation.openEmbeddedGenerate}
                      onToggleStar={stars.toggleStar}
                      onShowInFolder={starredView ? showInFolder : undefined}
                      currentFolder={itemFolder}
                      onCaptionSaved={gallery.onCaptionSaved}
                      selected={selectedPaths.has(gallery.itemDialog.selectedPath!)}
                      onToggleSelect={handleToggleSelectPath}
                    />
                  </Suspense>
                )}

                <ActivityPanel
                  currentFolder={folder?.path}
                  onOpenFolder={navigateTo}
                  onOpenSettingsPage={settings.showPage}
                  currentActions={automation.actions}
                  inspectorOpen={inspectorDocked}
                  overlay={activityOverlay}
                />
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
              onCaptionSaved={gallery.onCaptionSaved}
              issueResolver={gallery.issueResolver.overlay}
              instructions={gallery.instructions}
              duplicateResolver={duplicateResolver.overlay}
              qualityReview={qualityReview.overlay}
              candidateReview={candidateReview.overlay}
              jobStart={automation.jobStartConfirm}
              automation={automation.dialogs}
              workflows={automation.workflowOverlays}
              fileImport={fileDrop.overlay}
              createFolder={createFolder.overlay}
              renameFolder={renameFolder.overlay}
              deleteFolder={deleteFolder.overlay}
              settings={settings}
              shortcuts={shortcuts}
            />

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
