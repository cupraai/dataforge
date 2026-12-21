import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useInsertionEffect,
  useMemo,
  useState,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ThumbnailProvider } from "@/features/gallery/context/ThumbnailProvider";
import { AppFolderContent } from "@/app/components/AppFolderContent";
import { AppHeader } from "@/app/components/AppHeader";
import { AppOverlays } from "@/app/components/AppOverlays";
import { useAppWorkspace } from "@/app/hooks/useAppWorkspace";
import { GallerySelectionProvider } from "@/features/gallery/context/GallerySelectionContext";
import { useGalleryCardActions } from "@/features/gallery/hooks/useGalleryCardActions";
import { WorkspaceSidebar } from "@/app/components/WorkspaceSidebar";
import { ActiveFilters } from "@/features/gallery/components/ActiveFilters";
import { FolderNoteBanner } from "@/features/folder/components/FolderNoteBanner";
import { folderKey, foldersMatch, parentFolderPath } from "@/features/folder/lib/folderPath";
import { DEFAULT_STARRED_SORT } from "@/shared/constants";
import { WorkspaceActions, WorkspaceActivity } from "@/app/components/WorkspaceActions";
import { useExportNotifications } from "@/features/videoEditor/hooks/useExportNotifications";
import { useJobUndoNotifications } from "@/features/jobs/hooks/useJobUndoNotifications";
import { useJobOutcomeNotificationActions } from "@/features/jobs/hooks/useJobOutcomeNotificationActions";
import { useJobsActions } from "@/features/jobs/context/jobsActions";
import { VIDEO_PROJECTS_QUERY_KEY } from "@/features/videoEditor/hooks/useVideoProjectList";
import { useVideoEditorRoute } from "@/features/videoEditor/hooks/useVideoEditorRoute";
import { VideoEditorContext } from "@/features/videoEditor/context/VideoEditorContext";
import { useFolderInstructions } from "@/shared/hooks/useFolderInstructions";
import { ErrorBoundary } from "@/shared/ui/ErrorBoundary";

const VideoEditorWorkspace = lazy(() =>
  import("@/features/videoEditor/components/VideoEditorWorkspace").then((module) => ({
    default: module.VideoEditorWorkspace,
  })),
);

/** How long an exported video may take to show up in the listing before the open gives up. */
const OPEN_EXPORT_TIMEOUT_MS = 15_000;

export function AppContent() {
  const {
    mainRef,
    transitionRef,
    requestTransition,
    sidebarToggleRef,
    openVideoEditorRef,
    starredView,
    unavailableStarredCount,
    openStarred,
    stars,
    folder,
    loading,
    refreshing,
    error,
    folderNotFound,
    subfolders,
    filteredSubfolders,
    items,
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
    statsDialog,
    settings,
    shortcuts,
    duplicateResolver,
    qualityReview,
    candidateReview,
    sidecarSweep,
    settleAllCandidates,
  } = useAppWorkspace();
  const { instructions } = useFolderInstructions(folder?.path ?? "");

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
  const { showJob } = useJobsActions();
  useJobOutcomeNotificationActions({
    currentFolder: folder?.path,
    actions: automation.actions,
    showJob,
  });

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
        <div className="app">
          <WorkspaceSidebar
            currentFolder={folder?.path}
            note={folder?.note}
            hasInstructions={Boolean(folder?.has_sysprompt || folder?.has_caption_rules)}
            onEditInstructions={gallery.openSysPrompt}
            onNavigate={navigateTo}
            onCreateFolder={createFolder.openDialog}
            onOpenSettings={settings.show}
            onOpenStarred={openStarred}
            starredActive={starredView}
            onOpenVideoEditor={() => folder && openEditor({ kind: "new", path: folder.path })}
            videoEditorDisabled={!folder || folderNotFound}
            createDisabled={!folder || folderNotFound || createFolder.busy}
            toggleRef={sidebarToggleRef}
          />
          {(folder || starredView) && (
            <AppHeader
              folder={folder}
              folderNotFound={folderNotFound}
              refreshing={refreshing}
              onNavigate={navigateTo}
              activity={<WorkspaceActivity panel={automation.actions} />}
              toolbarProps={{
                // The Starred gallery spans folders: no folder actions, instructions or backups.
                actions: folder ? <WorkspaceActions panel={automation.actions} /> : undefined,
                subfolderCount: folder?.subfolder_count,
                fileCount: items.length,
                captionedCount: query.captionedCount,
                issueCount: gallery.issueCount,
                instructions: folder ? instructions : null,
                hasCaptionBackup: folder?.has_caption_backup ?? false,
                onOpenInstructions: folder ? gallery.openInstructions : undefined,
                onRestoreCaptions: () => automation.actions.onRequestStart("restore_captions"),
                statsLoading: loading && !refreshing,
                searchQuery: query.searchQuery,
                searchRegex: query.searchRegex,
                searchNames: query.searchNames,
                sort: query.sort,
                defaultSort: starredView ? DEFAULT_STARRED_SORT : undefined,
                filter: query.filter,
                filterCounts: query.filterCounts,
                mediaTypeFilter: query.mediaTypeFilter,
                mediaTypeFilterCounts: query.mediaTypeFilterCounts,
                fileFilter: query.fileFilter,
                fileFilterCounts: query.fileFilterCounts,
                statsOpen: statsDialog.open,
                onToggleStats: statsDialog.toggle,
                onSearchQueryChange: query.setSearchQuery,
                onSearchRegexChange: query.setSearchRegex,
                onSearchNamesChange: query.setSearchNames,
                onSortChange: query.setSort,
                onFilterChange: query.setFilter,
                onMediaTypeFilterChange: query.setMediaTypeFilter,
                onFileFilterChange: query.setFileFilter,
                rangeControls: {
                  ranges: query.ranges,
                  onRangesChange: query.setRanges,
                  rangeBaseItems: query.rangeBaseItems,
                },
              }}
            />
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

          <VideoEditorContext value={editorLauncher}>
            <AppOverlays
              currentJobActions={automation.actions}
              currentFolder={folder?.path}
              itemFolder={itemFolder}
              onOpenFolder={navigateTo}
              quickAction={quickAction}
              selectionActions={selectionActions.overlay}
              renameFile={cardActions.renameFile}
              sidecarSweep={sidecarSweep.overlay}
              settleAllCandidates={settleAllCandidates.overlay}
              onCaptionSaved={gallery.onCaptionSaved}
              gallery={{
                ...gallery.itemDialog,
                hasCaptionBackup: folder?.has_caption_backup ?? false,
                transitionRef,
                onReviewCandidate: candidateReview.reviewGalleryItemCandidate,
                onResolveDuplicate: duplicateResolver.resolveGalleryItemDuplicate,
                onReviewQuality: qualityReview.reviewGalleryItemQuality,
                // The video editor, or a run opened from this file's workflow, covers the viewer.
                suspended: editorRequest !== null || automation.dialogs.comfyRun.open,
                onGenerateFromWorkflow: automation.openEmbeddedGenerate,
                onToggleStar: stars.toggleStar,
                onShowInFolder: starredView ? showInFolder : undefined,
              }}
              issueResolver={gallery.issueResolver.overlay}
              instructions={gallery.instructions}
              stats={{
                open: statsDialog.open,
                items,
                onClose: statsDialog.close,
                onSearchWord: (word) => {
                  query.setSearchNames(false);
                  query.setSearchQuery(word);
                  statsDialog.close();
                },
                onFilterRange: (axis, range) => {
                  query.setRange(axis, range);
                  statsDialog.close();
                },
                onFilterAspect: (label) => {
                  query.setAspectFilter(label);
                  statsDialog.close();
                },
                onFilterExtension: (extension) => {
                  query.setExtensionFilter(extension);
                  statsDialog.close();
                },
              }}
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
          </VideoEditorContext>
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
      </GallerySelectionProvider>
    </ThumbnailProvider>
  );
}
