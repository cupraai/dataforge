import { useCallback, useMemo } from "react";
import type { ListingPatch } from "@/entities/asset/model/folderItemPatch";
import { useSelectionStore } from "@/entities/asset/selectionStore";
import { splitModels } from "@/entities/asset/model/models";
import type { InstructionKind } from "@/entities/caption/folderInstructions";
import { visibleFolders } from "@/entities/folder/hiddenFolders";
import { useFolderChangeDetection } from "@/entities/folder/useFolderChangeDetection";
import { useHiddenFolders } from "@/entities/folder/useHiddenFolders";
import { useSubfolderStats } from "@/entities/folder/useSubfolderStats";
import type {
  FolderTab,
  FolderTabTarget,
  ReviewQueueId,
} from "@/entities/navigation/folderHistory";
import { useHasRunningFolderJob } from "@/entities/operation/jobQueries";
import { STARRED_VIEW_KEY } from "@/shared/constants";
import { useDocumentTitle } from "@/shared/hooks/useDocumentTitle";
import type { WorkspaceTransition } from "@/shared/hooks/useWorkspaceTransitions";
import { useFolderNavigation } from "@/workspaces/library/useFolderNavigation";
import { useFolderScrollPosition } from "@/workspaces/library/useFolderScrollPosition";
import { useStarredGallery } from "@/workspaces/library/useStarredGallery";

interface UseLibraryFolderOptions {
  requestTransition: WorkspaceTransition;
}

/**
 * Owns the active folder or Starred listing, tab/folder navigation, live revision sync,
 * subfolder counts, scroll memory, and document title.
 */
export function useLibraryFolder({ requestTransition }: UseLibraryFolderOptions) {
  const clearSelection = useCallback(() => {
    useSelectionStore.getState().resetFolder();
  }, []);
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
  } = useFolderNavigation(clearSelection, requestTransition);

  // The Starred gallery lists files from every folder; folder-wide tools stand down there.
  const starredView = view === "starred";
  const starredGallery = useStarredGallery(starredView);
  const { patchListing: patchStarredListing, refresh: refreshStarred } = starredGallery;
  const loading = starredView ? starredGallery.loading : folderLoading;
  const refreshing = starredView ? starredGallery.refreshing : folderRefreshing;
  const error = starredView ? starredGallery.error : folderError;
  const refreshFolder = starredView ? refreshStarred : reloadFolder;
  const folderNotFound = error?.kind === "folder-not-found";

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
    ) => {
      if (folderNotFound && nextTab !== "files") return Promise.resolve();
      // Instructions keeps drafts for both documents alive across sub-tab switches.
      if (!starredView && tab === "instructions" && nextTab === "instructions") {
        selectTabBase(nextTab, options);
        return Promise.resolve();
      }
      return requestTransition(() => selectTabBase(nextTab, options));
    },
    [folderNotFound, requestTransition, selectTabBase, starredView, tab],
  );
  /** Turns the open editor's entry into this folder's, for the editor to reopen over it. */
  const showFolderUnderEditor = useCallback(
    (path: string) => navigateToBase(path, "swap"),
    [navigateToBase],
  );

  useFolderScrollPosition({
    intent: scrollIntent,
    folderPath: starredView ? STARRED_VIEW_KEY : folder?.path,
    loading,
    hasError: Boolean(error),
  });

  const folderLabel =
    folder?.breadcrumbs[folder.breadcrumbs.length - 1]?.name ?? folder?.path ?? "this folder";

  const hasRunningJob = useHasRunningFolderJob(starredView ? undefined : folder?.path);
  // Kept running while the folder is missing, so it recovers when a drive or folder comes back.
  // Paused while a job actively runs on this folder; job completion reloads the folder once.
  const { syncBaseline: syncFolderBaseline } = useFolderChangeDetection(
    folder?.path,
    hasRunningJob,
  );
  // A Starred change is confirmed by the next read of the listing, not a revision.
  const syncBaseline = useCallback(async () => {
    if (!starredView) await syncFolderBaseline();
  }, [starredView, syncFolderBaseline]);

  const allSubfolders = useMemo(() => folder?.subfolders ?? [], [folder?.subfolders]);
  const { hideHidden } = useHiddenFolders();
  const subfolders = useMemo(
    () => visibleFolders(allSubfolders, hideHidden),
    [allSubfolders, hideHidden],
  );

  // Model files leave the media grid, its filters, stats and jobs for a section of their own.
  const listedItems = starredView ? starredGallery.listing?.items : folder?.items;
  const { media: items, models } = useMemo(() => splitModels(listedItems ?? []), [listedItems]);

  useSubfolderStats(folder?.path, folder?.revision, allSubfolders, !folderNotFound);

  // The backend still refuses a folder holding files the gallery does not list.
  const folderIsEmpty =
    Boolean(folder?.parent) &&
    !folderNotFound &&
    !loading &&
    items.length === 0 &&
    models.length === 0 &&
    allSubfolders.length === 0;

  useDocumentTitle(starredView ? "Starred" : folder ? folderLabel : undefined);

  const patchItems = useCallback(
    (patch: ListingPatch) => {
      if (starredView) patchStarredListing(patch);
      else setFolder((current) => current && patch(current));
    },
    [patchStarredListing, setFolder, starredView],
  );

  return {
    starredView,
    tab,
    reviewQueue,
    instructionDoc,
    selectTab,
    folder,
    folderLabel,
    folderNotFound,
    folderIsEmpty,
    loading,
    refreshing,
    error,
    subfolders,
    items,
    models,
    unavailableStarredCount: starredView ? (starredGallery.listing?.unavailable_count ?? 0) : 0,
    setFolder,
    patchItems,
    refreshFolder,
    refreshFolderAndCounts,
    syncBaseline,
    navigateTo,
    openFolderTab,
    openStarred,
    showFolderUnderEditor,
  };
}
