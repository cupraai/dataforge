import { lazy, Suspense, useCallback, useInsertionEffect, useMemo, useRef } from "react";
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
import { useFolderAutomationHost } from "@/app/hooks/useFolderAutomationHost";
import { useFolderShellDialogs } from "@/app/hooks/useFolderShellDialogs";
import { usePendingGalleryOpen } from "@/app/hooks/usePendingGalleryOpen";
import { useSidebarState } from "@/app/hooks/useSidebarState";
import { ThumbnailProvider } from "@/entities/asset/thumbnails/ThumbnailProvider";
import { useActivityPanelStore } from "@/entities/operation/activityPanelStore";
import { VideoEditorContext } from "@/entities/project/VideoEditorContext";
import { VIDEO_PROJECTS_QUERY_KEY } from "@/entities/project/useVideoProjectList";
import { ActivityPanel } from "@/features/activity/ActivityPanel";
import { useJobOutcomeNotificationActions } from "@/features/activity/useJobOutcomeNotificationActions";
import { useJobUndoNotifications } from "@/features/activity/useJobUndoNotifications";
import { openSettingsDialog } from "@/features/settings/openSettingsDialog";
import { STARRED_VIEW_KEY } from "@/shared/constants";
import { useMediaQuery } from "@/shared/hooks/useMediaQuery";
import { useWorkspaceTransitions } from "@/shared/hooks/useWorkspaceTransitions";
import { classNames } from "@/shared/lib/classNames";
import { foldersMatch, parentFolderPath } from "@/shared/lib/folderPath";
import { OverlayHost } from "@/shared/overlays/OverlayHost";
import type { GalleryItem } from "@/shared/types";
import { ErrorBoundary } from "@/shared/ui/ErrorBoundary";
import { GallerySessionSync } from "@/workspaces/library/GallerySessionSync";
import { useGallerySessionSnapshot } from "@/workspaces/library/gallerySessionStore";
import { LibraryWorkspace } from "@/workspaces/library/LibraryWorkspace";
import { useLibraryFolder } from "@/workspaces/library/useLibraryFolder";
import { useReviewActions } from "@/workspaces/review/useReviewActions";
import { useExportNotifications } from "@/workspaces/timeline/hooks/useExportNotifications";
import { useVideoEditorRoute } from "@/workspaces/timeline/hooks/useVideoEditorRoute";

const VideoEditorWorkspace = lazy(() =>
  import("@/workspaces/timeline/components/VideoEditorWorkspace").then((module) => ({
    default: module.VideoEditorWorkspace,
  })),
);

/** Isolates thumbnail pausing to viewer state without subscribing `AppContent`. */
function ThumbnailHost({ children }: { children: React.ReactNode }) {
  const session = useGallerySessionSnapshot();
  const paused = Boolean(session?.selectedPath && (session.focusView || session.editExpanded));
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
  const showInspector =
    activeTab === "files" &&
    Boolean(session?.itemDialog.selectedPath) &&
    (session?.itemDialog.index ?? -1) >= 0;
  const inspectorDocked = showInspector && !session?.focusView && !session?.editExpanded;
  return (
    <div className={classNames("app__view", inspectorDocked && "app__view--has-inspector")}>
      {children}
    </div>
  );
}

/** Isolates ActivityPanel overlay mode without subscribing `AppContent` to viewer state. */
function ActivityPanelHost({
  activeTab,
  narrowActivity,
  ...props
}: {
  activeTab: string;
  narrowActivity: boolean;
  currentFolder: string | undefined;
  onOpenFolder: (path: string) => void;
  currentActions: React.ComponentProps<typeof ActivityPanel>["currentActions"];
}) {
  const session = useGallerySessionSnapshot();
  const showInspector =
    activeTab === "files" &&
    Boolean(session?.itemDialog.selectedPath) &&
    (session?.itemDialog.index ?? -1) >= 0;
  const inspectorDocked = showInspector && !session?.focusView && !session?.editExpanded;
  return (
    <ActivityPanel
      {...props}
      onOpenSettingsPage={openSettingsDialog}
      inspectorOpen={inspectorDocked}
      overlay={narrowActivity || activeTab === "review" || showInspector}
    />
  );
}

/** Frame-only app shell: holds zero dialog, filter, or selection state. */
export function AppContent() {
  const { transitionRef, requestTransition } = useWorkspaceTransitions();
  const sidebarToggleRef = useRef<(() => void) | null>(null);
  const openVideoEditorRef = useRef<(() => void) | null>(null);
  const openPaletteRef = useRef<(() => void) | null>(null);
  const editReviewItemRef = useRef<((item: GalleryItem) => void) | null>(null);
  const toggleSidebar = useCallback(() => sidebarToggleRef.current?.(), []);
  const openVideoEditor = useCallback(() => openVideoEditorRef.current?.(), []);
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

  const { automation } = useFolderAutomationHost({
    folder,
    folderNotFound,
    items,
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
  const showInFolder = useCallback(
    (path: string, target: string) => {
      void navigateTo(target);
      requestPendingOpen(path, target);
    },
    [navigateTo, requestPendingOpen],
  );
  const autoCaptionSingle = useCallback(
    (item: GalleryItem) => automation.requestStart("auto_caption", [item.file.path], "selected"),
    [automation],
  );
  const openCaptionRulesTab = useCallback(
    () => void selectTab("instructions", { doc: "caption_rules" }),
    [selectTab],
  );
  const openStatisticsTab = useCallback(() => void selectTab("statistics"), [selectTab]);

  useExportNotifications(editorRequest === null ? openExport : null);
  useJobUndoNotifications();
  const showJob = useActivityPanelStore((state) => state.showJob);
  const openActivity = useActivityPanelStore((state) => state.openActivity);
  useJobOutcomeNotificationActions({
    currentFolder: folder?.path,
    actions: automation.actions,
    showJob,
  });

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

  const activeTab = starredView ? "files" : lib.tab;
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
        automationActions={automation.actions}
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
            <SidebarHost
              open={sidebar.open}
              overlay={sidebar.overlay}
              onHide={sidebar.hide}
              folder={folder}
              currentSubfolders={lib.subfolders}
              onNavigate={navigateTo}
              onCreateFolder={folderDialogs.createFolder.openDialog}
              onOpenSettings={() => openSettingsDialog()}
              onOpenStarred={lib.openStarred}
              starredActive={starredView}
              onOpenVideoEditor={() => folder && openEditor({ kind: "new", path: folder.path })}
              videoEditorDisabled={!folder || folderNotFound}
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

              <WorkspaceViewFrame activeTab={activeTab}>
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
                      fileDrop={folderDialogs.fileDrop.dropZone}
                      onImportFiles={folderDialogs.fileDrop.importFiles}
                      folderActions={folderActions}
                      onNavigate={navigateTo}
                      onOpenVideoProject={editorLauncher.openProject}
                      onOpenInVideoEditor={editorLauncher.open}
                      automationActions={automation.actions}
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
                      onDocChange={(doc) => void selectTab("instructions", { doc, replace: true })}
                      onRequestJob={automation.requestStart}
                      transitionRef={transitionRef}
                    />
                  )}
                  {!starredView && folder && activeTab === "review" && (
                    <ReviewWorkspaceHost
                      folderPath={folder.path}
                      loading={loading}
                      items={items}
                      queue={lib.reviewQueue}
                      focusPath={review.focusPath}
                      onConsumeFocusPath={review.consumeFocusPath}
                      selectTab={selectTab}
                      onEditItem={handleEditReviewItem}
                      onRefreshFolder={lib.refreshFolder}
                      onRequestJob={automation.requestStart}
                      onGenerateFromWorkflow={automation.openEmbeddedGenerate}
                      transitionRef={transitionRef}
                      editorOpen={editorRequest !== null}
                    />
                  )}
                </div>

                <LibraryInspectorHost
                  activeTab={activeTab}
                  folderPath={folder?.path}
                  starredView={starredView}
                  hasCaptionBackup={folder?.has_caption_backup ?? false}
                  transitionRef={transitionRef}
                  editorOpen={editorRequest !== null}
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
                  onShowInFolder={showInFolder}
                />

                {editorRequest === null && (
                  <ActivityPanelHost
                    activeTab={activeTab}
                    narrowActivity={narrowActivity}
                    currentFolder={folder?.path}
                    onOpenFolder={navigateTo}
                    currentActions={automation.actions}
                  />
                )}
              </WorkspaceViewFrame>

              {(folder || starredView) && (
                <StatusBarHost
                  starredView={starredView}
                  subfolderCount={folder?.subfolder_count}
                  onOpenActivity={openActivity}
                  onOpenSettingsPage={openSettingsDialog}
                />
              )}
            </div>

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
      </ThumbnailHost>
    </>
  );
}
