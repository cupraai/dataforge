import {
  lazy,
  Suspense,
  useCallback,
  useInsertionEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { ActivityButton } from "@/app/components/ActivityButton";
import {
  InstructionsWorkspaceHost,
  LibraryInspectorHost,
  PaletteHost,
  ReviewEditReturnHost,
  ReviewWorkspaceHost,
  SidebarHost,
  StatisticsWorkspaceHost,
  StatusBarHost,
  TopBarHost,
} from "@/app/components/ShellHosts";
import { FolderAutomationSync } from "@/app/hooks/FolderAutomationSync";
import { useFolderAutomationSnapshot } from "@/app/hooks/folderAutomationStore";
import { useFolderShellDialogs } from "@/app/hooks/useFolderShellDialogs";
import { usePendingGalleryOpen } from "@/app/hooks/usePendingGalleryOpen";
import { useSidebarState } from "@/app/hooks/useSidebarState";
import { ThumbnailProvider } from "@/entities/asset/thumbnails/ThumbnailProvider";
import { VIDEO_EDITOR_ADDRESS } from "@/entities/navigation/editorLocation";
import { STUDIO_ADDRESS } from "@/entities/navigation/studioLocation";
import { useEditorRoute } from "@/entities/navigation/useEditorRoute";
import {
  resolvedFocusView,
  successorPath,
  UNSET_VIEWER_RESET_TOKEN,
  useViewerStore,
} from "@/entities/navigation/viewerStore";
import { useActivityPanelStore } from "@/entities/operation/activityPanelStore";
import { VideoEditorContext } from "@/entities/project/VideoEditorContext";
import { ProjectOpening } from "@/entities/project/ui/ProjectOpening";
import { STUDIO_PROJECTS_QUERY_KEY } from "@/entities/project/useStudioProjectList";
import { VIDEO_PROJECTS_QUERY_KEY } from "@/entities/project/useVideoProjectList";
import { ActivityPanel } from "@/features/activity/ActivityPanel";
import { useJobUndoNotifications } from "@/features/activity/useJobUndoNotifications";
import { openSettingsDialog } from "@/features/settings/openSettingsDialog";
import { STARRED_VIEW_KEY } from "@/shared/constants";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import { useMediaQuery } from "@/shared/hooks/useMediaQuery";
import { useWorkspaceTransitions } from "@/shared/hooks/useWorkspaceTransitions";
import { iconBookImage, iconClapperboard } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { foldersMatch, parentFolderPath } from "@/shared/lib/folderPath";
import { OverlayHost } from "@/shared/overlays/OverlayHost";
import type { GalleryItem } from "@/shared/types";
import { ErrorBoundary } from "@/shared/ui/ErrorBoundary";
import { GallerySessionSync } from "@/workspaces/library/GallerySessionSync";
import { useGallerySessionSnapshot } from "@/workspaces/library/gallerySessionStore";
import { LibraryWorkspace } from "@/workspaces/library/LibraryWorkspace";
import type { GallerySession } from "@/workspaces/library/useGallerySession";
import { useLibraryFolder } from "@/workspaces/library/useLibraryFolder";
import { useReviewActions } from "@/workspaces/review/useReviewActions";
import { openNewStudioProject } from "@/workspaces/studio/openNewStudioProject";
import { useExportNotifications } from "@/workspaces/timeline/hooks/useExportNotifications";

const VideoEditorWorkspace = lazy(() =>
  import("@/workspaces/timeline/components/VideoEditorWorkspace").then((module) => ({
    default: module.VideoEditorWorkspace,
  })),
);

const StudioWorkspace = lazy(() =>
  import("@/workspaces/studio/components/StudioWorkspace").then((module) => ({
    default: module.StudioWorkspace,
  })),
);

function activeViewerPath(
  state: Pick<
    ReturnType<typeof useViewerStore.getState>,
    "selectedPath" | "navigationPaths" | "resetToken" | "pendingRename"
  >,
  session: GallerySession | null,
): string | null {
  if (!session) return null;
  const isResetting =
    state.resetToken !== UNSET_VIEWER_RESET_TOKEN &&
    !Object.is(state.resetToken, session.folderResetToken);
  const rawSelectedPath = isResetting ? null : state.selectedPath;
  if (!rawSelectedPath) return null;
  const present = session.dialogPathSet;
  const awaitingRename = Boolean(
    state.pendingRename &&
    rawSelectedPath === state.pendingRename.to &&
    !present.has(state.pendingRename.to) &&
    present.has(state.pendingRename.from),
  );
  const paths = isResetting ? null : state.navigationPaths;
  if (present.has(rawSelectedPath) || awaitingRename) {
    return paths && paths.includes(rawSelectedPath) ? rawSelectedPath : null;
  }
  return successorPath(paths ?? [], rawSelectedPath, (path) => present.has(path));
}

/** Isolates thumbnail pausing to viewer state without subscribing `AppContent`. */
function ThumbnailHost({ children }: { children: React.ReactNode }) {
  const session = useGallerySessionSnapshot();
  const paused = useViewerStore((state) => {
    const path = activeViewerPath(state, session);
    if (!path || !session) return false;
    const focusExpanded = resolvedFocusView(state) && !session.modelPathSet.has(path);
    return focusExpanded || state.editExpanded;
  });
  return <ThumbnailProvider paused={paused}>{children}</ThumbnailProvider>;
}

/** Isolates inspector docking class without subscribing `AppContent` to viewer state. */
function WorkspaceViewFrame({
  activeTab,
  children,
}: {
  activeTab: string;
  children: React.ReactNode;
}) {
  const session = useGallerySessionSnapshot();
  const inspectorDocked = useViewerStore((state) => {
    if (activeTab !== "files") return false;
    const path = activeViewerPath(state, session);
    if (!path || !session) return false;
    const focusExpanded = resolvedFocusView(state) && !session.modelPathSet.has(path);
    return !focusExpanded && !state.editExpanded;
  });
  return (
    <div className={classNames("app__view", inspectorDocked && "app__view--has-inspector")}>
      {children}
    </div>
  );
}

/** Isolates LibraryWorkspace from automation updates so AppContent stays unsubscribed. */
function LibraryWorkspaceHost(
  props: Omit<React.ComponentProps<typeof LibraryWorkspace>, "automationActions">,
) {
  const automation = useFolderAutomationSnapshot();
  return <LibraryWorkspace {...props} automationActions={automation?.actions} />;
}

/** Isolates ActivityPanel overlay mode and automation actions from `AppContent`. */
function ActivityPanelHost({
  activeTab,
  narrowActivity,
  currentFolder,
  onOpenFolder,
  onOpenStudioProject,
}: {
  activeTab: string;
  narrowActivity: boolean;
  currentFolder: string | undefined;
  onOpenFolder: (path: string) => void;
  onOpenStudioProject: (path: string) => void;
}) {
  const session = useGallerySessionSnapshot();
  const automation = useFolderAutomationSnapshot();
  const showInspector = useViewerStore((state) => {
    if (activeTab !== "files") return false;
    return activeViewerPath(state, session) !== null;
  });
  const inspectorDocked = useViewerStore((state) => {
    if (activeTab !== "files") return false;
    const path = activeViewerPath(state, session);
    if (!path || !session) return false;
    const focusExpanded = resolvedFocusView(state) && !session.modelPathSet.has(path);
    return !focusExpanded && !state.editExpanded;
  });
  return (
    <ActivityPanel
      currentFolder={currentFolder}
      onOpenFolder={onOpenFolder}
      onOpenStudioProject={onOpenStudioProject}
      currentActions={automation?.actions}
      onOpenSettingsPage={openSettingsDialog}
      inspectorOpen={inspectorDocked}
      overlay={narrowActivity || activeTab === "review" || showInspector}
    />
  );
}

/** Covers the viewport while a lazy editor chunk loads, so the gallery never flashes under it. */
function EditorSuspenseFallback({
  onShow,
  ...props
}: ComponentProps<typeof ProjectOpening> & { onShow: () => void }) {
  useLayoutEffect(onShow, [onShow]);
  return <ProjectOpening {...props} />;
}

/** Offers finished video exports from inside Studio, which saves before it is left. */
function StudioExportNotifications({ onOpen }: { onOpen: (path: string) => void }) {
  const onOpenRef = useLatestRef(onOpen);
  useExportNotifications(useCallback((path: string) => onOpenRef.current(path), [onOpenRef]));
  return null;
}

/** Frame-only app shell: holds zero dialog, filter, or selection state. */
export function AppContent() {
  const { transitionRef, requestTransition } = useWorkspaceTransitions();
  const sidebarToggleRef = useRef<(() => void) | null>(null);
  const openVideoEditorRef = useRef<(() => void) | null>(null);
  const newStudioProjectRef = useRef<(() => void) | null>(null);
  const openPaletteRef = useRef<(() => void) | null>(null);
  const editReviewItemRef = useRef<((item: GalleryItem) => void) | null>(null);
  const toggleSidebar = useCallback(() => sidebarToggleRef.current?.(), []);
  const openVideoEditor = useCallback(() => openVideoEditorRef.current?.(), []);
  const newStudioProject = useCallback(() => newStudioProjectRef.current?.(), []);
  const openPalette = useCallback(() => openPaletteRef.current?.(), []);
  const handleEditReviewItem = useCallback(
    (item: GalleryItem) => editReviewItemRef.current?.(item),
    [],
  );
  const sidebar = useSidebarState();
  const narrowActivity = useMediaQuery("(max-width: 979px)");

  const lib = useLibraryFolder({ requestTransition });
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

  const review = useReviewActions({
    folderPath: folder?.path,
    starredView,
    selectTab,
    openFolderTab: lib.openFolderTab,
  });

  const queryClient = useQueryClient();
  // Leaving the editor re-reads drafts so freshly saved or renamed projects appear promptly.
  const editor = useEditorRoute(
    VIDEO_EDITOR_ADDRESS,
    useCallback(() => {
      void queryClient.invalidateQueries({ queryKey: VIDEO_PROJECTS_QUERY_KEY });
    }, [queryClient]),
  );
  const studio = useEditorRoute(
    STUDIO_ADDRESS,
    useCallback(() => {
      void queryClient.invalidateQueries({ queryKey: STUDIO_PROJECTS_QUERY_KEY });
    }, [queryClient]),
  );
  const editorRequest = editor.request;
  const studioPath = studio.request;
  /** The video editor or Studio lies over the gallery. */
  const editorOpen = editorRequest !== null || studioPath !== null;
  // Direct refresh onto an editor route skips mounting the gallery shell until the user leaves it.
  const [galleryMounted, setGalleryMounted] = useState(!editorOpen);
  if (!editorOpen && !galleryMounted) setGalleryMounted(true);
  const [openingShown, setOpeningShown] = useState(editorOpen);
  if (!editorOpen && openingShown) setOpeningShown(false);
  const markOpeningShown = useCallback(() => setOpeningShown(true), []);
  const instantOpening = !galleryMounted || openingShown;
  const { open: openEditor, close: closeVideoEditor, switchTo: switchEditor } = editor;
  const { open: openStudio, close: closeStudio, switchTo: switchStudio } = studio;
  /** Goes back to the gallery from whichever of the two is open. */
  const closeEditor = useCallback(
    (then?: () => void) => closeVideoEditor(() => closeStudio(then)),
    [closeStudio, closeVideoEditor],
  );
  useInsertionEffect(() => {
    sidebarToggleRef.current = editorOpen ? null : sidebar.toggle;
    openVideoEditorRef.current = folder
      ? () => openEditor({ kind: "new", path: folder.path })
      : null;
    newStudioProjectRef.current = folder
      ? () => openNewStudioProject({ folder: folder.path, items, onCreated: openStudio })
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

  const requestPendingOpen = usePendingGalleryOpen({ folderPath: folder?.path, loading });
  const openExport = useCallback(
    (path: string) => {
      closeEditor(() => {
        const target = parentFolderPath(path);
        if (!foldersMatch(folder?.path, target)) void navigateTo(target);
        requestPendingOpen(path, target);
      });
    },
    [closeEditor, folder?.path, navigateTo, requestPendingOpen],
  );
  const openProjectElsewhere = useCallback(
    (path: string) =>
      switchEditor({ kind: "project", path }, () => showFolderUnderEditor(parentFolderPath(path))),
    [showFolderUnderEditor, switchEditor],
  );
  const openStoryElsewhere = useCallback(
    (path: string) => switchStudio(path, () => showFolderUnderEditor(parentFolderPath(path))),
    [showFolderUnderEditor, switchStudio],
  );
  const openVideoOfStory = useCallback(
    (path: string) =>
      closeStudio(() => {
        void showFolderUnderEditor(parentFolderPath(path)).then(() =>
          openEditor({ kind: "project", path }),
        );
      }),
    [closeStudio, openEditor, showFolderUnderEditor],
  );
  const showInFolder = useCallback(
    (path: string, target: string) => {
      void navigateTo(target);
      requestPendingOpen(path, target);
    },
    [navigateTo, requestPendingOpen],
  );
  const openCaptionRulesTab = useCallback(
    () => void selectTab("instructions", { doc: "caption_rules" }),
    [selectTab],
  );
  const openStatisticsTab = useCallback(() => void selectTab("statistics"), [selectTab]);

  useExportNotifications(editorOpen ? null : openExport);
  useJobUndoNotifications();
  const openActivity = useActivityPanelStore((state) => state.openActivity);

  const folderActions = useMemo(
    () => ({
      createBusy: folderDialogs.createFolder.busy,
      onCreate: folderDialogs.createFolder.openDialog,
      onRename: folderDialogs.renameFolder.openDialog,
      onDelete: folderDialogs.deleteFolder.openDialog,
    }),
    [
      folderDialogs.createFolder.busy,
      folderDialogs.createFolder.openDialog,
      folderDialogs.deleteFolder.openDialog,
      folderDialogs.renameFolder.openDialog,
    ],
  );
  const reviewCardActions = useMemo(
    () => ({
      onResolveIssue: review.resolveIssue,
      onReviewCandidate: review.reviewCandidate,
      onResolveDuplicate: review.resolveDuplicate,
      onReviewQuality: review.reviewQuality,
    }),
    [review.resolveDuplicate, review.resolveIssue, review.reviewCandidate, review.reviewQuality],
  );

  const activeTab = starredView || folderNotFound ? "files" : lib.tab;
  const router = useRouter();

  return (
    <>
      <GallerySessionSync
        items={items}
        models={lib.models}
        folderPath={folder?.path}
        viewKey={starredView ? STARRED_VIEW_KEY : folder?.path}
        setFolder={lib.setFolder}
        patchItems={lib.patchItems}
        refreshFolder={lib.refreshFolder}
        syncBaseline={lib.syncBaseline}
        requestTransition={requestTransition}
      />
      <FolderAutomationSync
        folder={folder}
        folderNotFound={folderNotFound}
        items={items}
        folderAutomation={folderDialogs.folderAutomation}
        requestTransition={requestTransition}
        selectTab={selectTab}
        openReviewTab={review.openTab}
      />
      <PaletteHost
        openRef={openPaletteRef}
        folder={folder}
        folderLabel={lib.folderLabel}
        folderNotFound={folderNotFound}
        starredView={starredView}
        items={items}
        navigateTo={navigateTo}
        onOpenStarred={lib.openStarred}
        refreshFolder={lib.refreshFolderAndCounts}
        onCreateFolder={folderDialogs.createFolder.openDialog}
        onRenameFolder={folderDialogs.renameFolder.openDialog}
        onDeleteFolder={folderDialogs.deleteFolder.openDialog}
        onEditCaptionRules={openCaptionRulesTab}
        onOpenVideoEditor={openVideoEditor}
        onNewStudioProject={newStudioProject}
        onShowStats={openStatisticsTab}
        onToggleSidebar={toggleSidebar}
      />
      <ReviewEditReturnHost
        activeTab={activeTab}
        items={items}
        selectTab={selectTab}
        focusReviewOn={review.focusReviewOn}
        goBack={() => router.history.back()}
        onEditItemRef={editReviewItemRef}
      />

      <ThumbnailHost>
        <VideoEditorContext value={editorLauncher}>
          <div className="app">
            {galleryMounted && (
              <>
                <SidebarHost
                  open={sidebar.open}
                  overlay={sidebar.overlay}
                  onHide={sidebar.hide}
                  folder={folder}
                  folderNotFound={folderNotFound}
                  loading={loading}
                  currentSubfolders={lib.subfolders}
                  onNavigate={navigateTo}
                  onCreateFolder={folderDialogs.createFolder.openDialog}
                  onOpenSettings={() => openSettingsDialog()}
                  onOpenStarred={lib.openStarred}
                  starredActive={starredView}
                  onOpenVideoEditor={openVideoEditor}
                  onNewStudioProject={newStudioProject}
                  projectsDisabled={!folder || folderNotFound}
                  createDisabled={!folder || folderNotFound || folderDialogs.createFolder.busy}
                />

                <div className="app__body">
                  {(folder || starredView) && (
                    <TopBarHost
                      folder={folder}
                      folderNotFound={folderNotFound}
                      starredView={starredView}
                      refreshing={lib.refreshing}
                      sidebarOpen={sidebar.open}
                      onShowSidebar={sidebar.show}
                      activeTab={activeTab}
                      onSelectTab={(nextTab) => void selectTab(nextTab)}
                      fileCount={items.length}
                      onNavigate={navigateTo}
                      onOpenQuickActions={openPalette}
                      onImportFiles={
                        folder && !folderNotFound
                          ? (files) => void folderDialogs.fileDrop.importFiles(files)
                          : undefined
                      }
                      onRenameFolder={
                        folderIsEmpty ? folderDialogs.renameFolder.openDialog : undefined
                      }
                      onDeleteFolder={
                        folderIsEmpty ? folderDialogs.deleteFolder.openDialog : undefined
                      }
                    />
                  )}

                  <WorkspaceViewFrame activeTab={activeTab}>
                    <div className="app__work">
                      {activeTab === "files" && (
                        <LibraryWorkspaceHost
                          folder={folder}
                          folderNotFound={folderNotFound}
                          folderIsEmpty={folderIsEmpty}
                          starredView={starredView}
                          unavailableStarredCount={lib.unavailableStarredCount}
                          loading={loading}
                          error={lib.error}
                          subfolders={lib.subfolders}
                          fileDrop={folderDialogs.fileDrop.dropZone}
                          onImportFiles={folderDialogs.fileDrop.importFiles}
                          folderActions={folderActions}
                          onNavigate={navigateTo}
                          onOpenVideoProject={editorLauncher.openProject}
                          onOpenStudioProject={openStudio}
                          onOpenInVideoEditor={editorLauncher.open}
                          reviewActions={reviewCardActions}
                          requestTransition={requestTransition}
                        />
                      )}
                      {!starredView && folder && activeTab === "statistics" && (
                        <StatisticsWorkspaceHost
                          folderPath={folder.path}
                          onOpenFiles={() => void selectTab("files")}
                          onOpenReview={() => void selectTab("review")}
                          onOpenItem={(path) => requestPendingOpen(path, folder.path)}
                        />
                      )}
                      {!starredView && folder && activeTab === "instructions" && (
                        <InstructionsWorkspaceHost
                          folderPath={folder.path}
                          items={items}
                          doc={lib.instructionDoc ?? "sysprompt"}
                          onDocChange={(doc) =>
                            void selectTab("instructions", { doc, replace: true })
                          }
                          transitionRef={transitionRef}
                        />
                      )}
                      {!starredView && folder && activeTab === "review" && (
                        <ReviewWorkspaceHost
                          folderPath={folder.path}
                          loading={loading}
                          items={items}
                          orphanedCandidateCount={folder.orphaned_candidate_count}
                          queue={lib.reviewQueue}
                          focusPath={review.focusPath}
                          onConsumeFocusPath={review.consumeFocusPath}
                          selectTab={selectTab}
                          onEditItem={handleEditReviewItem}
                          onRefreshFolder={lib.refreshFolder}
                          transitionRef={transitionRef}
                          editorOpen={editorOpen}
                        />
                      )}
                    </div>

                    <LibraryInspectorHost
                      activeTab={activeTab}
                      folderPath={folder?.path}
                      starredView={starredView}
                      hasCaptionBackup={folder?.has_caption_backup ?? false}
                      transitionRef={transitionRef}
                      editorOpen={editorOpen}
                      onResolveIssue={review.resolveIssue}
                      onReviewCandidate={review.reviewCandidate}
                      onResolveDuplicate={review.resolveDuplicate}
                      onReviewQuality={review.reviewQuality}
                      onShowInFolder={showInFolder}
                    />

                    {!editorOpen && (
                      <ActivityPanelHost
                        activeTab={activeTab}
                        narrowActivity={narrowActivity}
                        currentFolder={folder?.path}
                        onOpenFolder={navigateTo}
                        onOpenStudioProject={openStudio}
                      />
                    )}
                  </WorkspaceViewFrame>

                  {(folder || starredView) && (
                    <StatusBarHost
                      starredView={starredView}
                      folderNotFound={folderNotFound}
                      subfolderCount={folder?.subfolder_count}
                      onOpenActivity={openActivity}
                      onOpenSettingsPage={openSettingsDialog}
                    />
                  )}
                </div>
              </>
            )}

            <OverlayHost />

            {editorRequest && (
              <ErrorBoundary
                title="The video editor ran into an error"
                description="The editor could not finish drawing this project. Saved changes remain on disk."
                resetLabel="Back to gallery"
                onReset={() => closeEditor()}
              >
                <Suspense
                  fallback={
                    <EditorSuspenseFallback
                      block="video-editor"
                      label="Video editor"
                      icon={iconClapperboard}
                      error={null}
                      instant={!galleryMounted}
                      onShow={markOpeningShown}
                      onExit={() => closeEditor()}
                    />
                  }
                >
                  <VideoEditorWorkspace
                    request={editorRequest}
                    items={items}
                    instantOpening={instantOpening}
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

            {studioPath !== null && (
              <ErrorBoundary
                title="Studio ran into an error"
                description="Studio could not finish drawing this project. Saved changes remain on disk."
                resetLabel="Back to gallery"
                onReset={() => closeEditor()}
              >
                <Suspense
                  fallback={
                    <EditorSuspenseFallback
                      block="studio"
                      label="Studio"
                      icon={iconBookImage}
                      error={null}
                      instant={!galleryMounted}
                      onShow={markOpeningShown}
                      onExit={() => closeEditor()}
                    />
                  }
                >
                  <StudioWorkspace
                    path={studioPath}
                    items={loading ? null : items}
                    instantOpening={instantOpening}
                    activity={{
                      button: <ActivityButton />,
                      panel: (leave: (then: () => void) => void) => (
                        <>
                          <ActivityPanel
                            currentFolder={folder?.path}
                            onOpenFolder={(path) =>
                              leave(() => closeEditor(() => void navigateTo(path)))
                            }
                            overlay
                            dialogDepth={1}
                          />
                          <StudioExportNotifications
                            onOpen={(path) => leave(() => openExport(path))}
                          />
                        </>
                      ),
                    }}
                    onExit={() => closeEditor()}
                    onRelocate={studio.relocate}
                    onOpenProject={openStoryElsewhere}
                    onOpenVideoProject={openVideoOfStory}
                    onShowFolder={(path) => closeEditor(() => void navigateTo(path))}
                  />
                </Suspense>
              </ErrorBoundary>
            )}
          </div>
        </VideoEditorContext>
      </ThumbnailHost>
    </>
  );
}
