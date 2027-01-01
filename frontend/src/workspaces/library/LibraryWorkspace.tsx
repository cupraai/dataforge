import { useCallback, useMemo, useRef, useState } from "react";
import { useSelectedPaths } from "@/entities/asset/selectionStore";
import { useHasActiveFilters, useHasActiveSearch } from "@/entities/folder/searchFilterStore";
import { useInspectedPath, useViewerStore } from "@/entities/navigation/viewerStore";
import type { AutomationActions } from "@/entities/operation/automationActions";
import { useUiSettings, useUpdateUiSettings } from "@/entities/preferences/uiPreferences";
import type { FolderDropZone } from "@/features/files/useFolderFileDrop";
import { useStarActions } from "@/features/files/useStarActions";
import { usePictureSize } from "@/features/gallery/hooks/usePictureSize";
import {
  GallerySelectionControls,
  type GallerySelectionBatchActions,
} from "@/features/gallery/GallerySelectionControls";
import { GallerySnowfall } from "@/features/gallery/GallerySnowfall";
import type { GalleryScrollHandle } from "@/features/gallery/lib/galleryScrollHandle";
import { galleryItemToStripTick } from "@/features/gallery/lib/stripTick";
import { Toolbar } from "@/features/gallery/Toolbar";
import type { FolderError } from "@/shared/api/http";
import { DEFAULT_STARRED_SORT } from "@/shared/constants";
import type { WorkspaceTransition } from "@/shared/hooks/useWorkspaceTransitions";
import type { FolderResponse, GalleryItem, Subfolder } from "@/shared/types";
import { Strip } from "@/shared/ui/Strip";
import { AppFolderContent } from "@/workspaces/library/AppFolderContent";
import { useGallerySessionSnapshot } from "@/workspaces/library/gallerySessionStore";
import { useGalleryCardActions } from "@/workspaces/library/useGalleryCardActions";
import { useGallerySelectionActions } from "@/workspaces/library/useGallerySelectionActions";

interface LibraryFolderActions {
  createBusy: boolean;
  onCreate: (() => void) | undefined;
  onRename: (() => void) | undefined;
  onDelete: (() => void) | undefined;
}

interface LibraryCardReviewActions {
  onResolveIssue: (item: GalleryItem) => void;
  onReviewCandidate: (item: GalleryItem) => void;
  onResolveDuplicate: (item: GalleryItem) => void;
  onReviewQuality: (item: GalleryItem) => void;
}

interface LibraryWorkspaceProps {
  folder: FolderResponse | null;
  folderNotFound: boolean;
  folderIsEmpty: boolean;
  starredView: boolean;
  unavailableStarredCount: number;
  loading: boolean;
  error: FolderError | null;
  subfolders: Subfolder[];
  fileDrop: FolderDropZone;
  onImportFiles: (files: File[]) => void | Promise<void>;
  folderActions: LibraryFolderActions;
  onNavigate: (path?: string) => void;
  onOpenVideoProject: (path: string) => void;
  onOpenStudioProject: (path: string) => void;
  onOpenInVideoEditor: (path: string) => void;
  automationActions: AutomationActions | undefined;
  reviewActions: LibraryCardReviewActions;
  requestTransition: WorkspaceTransition;
}

const EMPTY_ITEMS: GalleryItem[] = [];

/** Subscribes to selectedPaths in isolation so toggling a card never re-renders the gallery. */
function SelectionBarHost({
  starredView,
  filteredItems,
  visiblePaths,
  actions,
  automation,
}: {
  starredView: boolean;
  filteredItems: readonly GalleryItem[];
  visiblePaths: readonly string[];
  actions: GallerySelectionBatchActions;
  automation: AutomationActions | undefined;
}) {
  const selectedPaths = useSelectedPaths();
  const selectedItems = useMemo(
    () =>
      selectedPaths.size === 0
        ? EMPTY_ITEMS
        : filteredItems.filter((item) => selectedPaths.has(item.file.path)),
    [filteredItems, selectedPaths],
  );
  const { selectionStarred, starSelection } = useStarActions({ starredView, selectedItems });

  return (
    <GallerySelectionControls
      visiblePaths={visiblePaths}
      actions={actions}
      selectionStarred={selectionStarred}
      onStarSelection={starSelection}
      automation={!starredView ? automation : undefined}
    />
  );
}

/** Isolates the active-item strip tick so paging never re-renders the gallery grid. */
function GalleryStripHost({
  filteredItems,
  viewportRange,
  onSeek,
}: {
  filteredItems: GalleryItem[];
  viewportRange: readonly [number, number];
  onSeek: (index: number) => void;
}) {
  const inspectedPath = useInspectedPath();
  const inspectedFilteredIndex = useMemo(() => {
    if (!inspectedPath) return null;
    const found = filteredItems.findIndex((entry) => entry.file.path === inspectedPath);
    return found >= 0 ? found : null;
  }, [filteredItems, inspectedPath]);

  return (
    <Strip
      items={filteredItems}
      tick={galleryItemToStripTick}
      windowRange={filteredItems.length > 0 ? viewportRange : undefined}
      activeIndex={inspectedFilteredIndex}
      height={26}
      label="Files in gallery order. Height is caption length, color is state."
      onSeek={onSeek}
    />
  );
}

/**
 * Self-composed Library workspace reading the active gallery session store directly.
 * Does not subscribe to `selectedPaths`, so toggling a card never re-renders the grid.
 */
export function LibraryWorkspace({
  folder,
  folderNotFound,
  folderIsEmpty,
  starredView,
  unavailableStarredCount,
  loading,
  error,
  subfolders,
  fileDrop,
  onImportFiles,
  folderActions,
  onNavigate,
  onOpenVideoProject,
  onOpenStudioProject,
  onOpenInVideoEditor,
  automationActions,
  reviewActions,
  requestTransition,
}: LibraryWorkspaceProps) {
  const session = useGallerySessionSnapshot();
  const { galleryCards, gallerySnowfall } = useUiSettings();
  const updateUiSettings = useUpdateUiSettings();
  const { pictureSize, setPictureSize } = usePictureSize();
  const hasActiveSearch = useHasActiveSearch();
  const hasActiveFilters = useHasActiveFilters();
  const galleryScrollRef = useRef<GalleryScrollHandle>(null);
  const emptyImportInputRef = useRef<HTMLInputElement>(null);
  const [viewportRange, setViewportRange] = useState<readonly [number, number]>([0, 0]);

  const query = session?.query;
  const items = session?.items ?? EMPTY_ITEMS;
  const models = session?.models ?? EMPTY_ITEMS;
  const filteredModels = session?.filteredModels ?? EMPTY_ITEMS;
  const filteredItems = query?.filteredItems ?? EMPTY_ITEMS;
  const displayMode = session?.displayMode ?? "large";
  const openGalleryItem = session?.openGalleryItem;
  const resetFilters = query?.resetFilters;
  const setSearchQuery = query?.setSearchQuery;

  const visiblePaths = useMemo(
    () => filteredItems.map((entry) => entry.file.path),
    [filteredItems],
  );
  const noopAsync = useCallback(async () => {}, []);
  const noopVoid = useCallback(() => {}, []);

  const selectionActions = useGallerySelectionActions({
    currentFolder: folder?.path,
    visiblePaths,
    onDeleted: session?.onGalleryItemsDeleted ?? noopAsync,
    onMoved: session?.onGalleryItemsMoved ?? noopAsync,
    onCopied: session?.onGalleryItemsCopied ?? noopAsync,
  });

  const { toggleStar } = useStarActions({ starredView, selectedItems: EMPTY_ITEMS });
  const openFocusItem = useCallback(
    (path: string) => {
      useViewerStore.getState().setFocusView(true);
      openGalleryItem?.(path);
    },
    [openGalleryItem],
  );
  const handleResetAllFilters = useCallback(() => {
    resetFilters?.();
    if (hasActiveSearch) setSearchQuery?.("");
  }, [hasActiveSearch, resetFilters, setSearchQuery]);

  const cardActions = useGalleryCardActions({
    requestTransition,
    openItem: openGalleryItem ?? noopVoid,
    openInVideoEditor: onOpenInVideoEditor,
    startTransferFor: selectionActions.startTransferFor,
    openDeleteConfirmFor: selectionActions.openDeleteConfirmFor,
    onResolveIssue: reviewActions.onResolveIssue,
    onReviewCandidate: reviewActions.onReviewCandidate,
    onResolveDuplicate: reviewActions.onResolveDuplicate,
    onReviewQuality: reviewActions.onReviewQuality,
    onRenamed: session?.onGalleryItemRenamed ?? noopVoid,
    onToggleStar: toggleStar,
  });

  const isFiltered = hasActiveSearch || hasActiveFilters;
  const showFolderOverview =
    !starredView &&
    Boolean(folder) &&
    !folderNotFound &&
    !loading &&
    !error &&
    items.length === 0 &&
    models.length === 0 &&
    subfolders.length > 0 &&
    !isFiltered;

  const handleStripSeek = useCallback((index: number) => {
    galleryScrollRef.current?.scrollToIndex(index);
  }, []);

  const handleVisibleRangeChange = useCallback((next: readonly [number, number]) => {
    setViewportRange((current) =>
      current[0] === next[0] && current[1] === next[1] ? current : next,
    );
  }, []);

  return (
    <div className="files">
      {((folder && !folderNotFound) || starredView) && !showFolderOverview && query && session && (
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
              filteredCount={filteredItems.length}
              displayMode={displayMode}
              onDisplayModeChange={session.setDisplayMode}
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
            <GalleryStripHost
              filteredItems={filteredItems}
              viewportRange={viewportRange}
              onSeek={handleStripSeek}
            />
          </div>
        </>
      )}

      <main className="main files__scroller">
        {gallerySnowfall && <GallerySnowfall />}
        <div className="main__inner">
          {query && session && (
            <AppFolderContent
              error={error}
              loading={loading}
              folder={folder}
              starred={starredView}
              unavailableStarredCount={unavailableStarredCount}
              subfolders={subfolders}
              onNavigate={onNavigate}
              onCreateFolder={
                folder && !folderNotFound && !folderActions.createBusy
                  ? folderActions.onCreate
                  : undefined
              }
              onRenameFolder={folderIsEmpty ? folderActions.onRename : undefined}
              onDeleteFolder={folderIsEmpty ? folderActions.onDelete : undefined}
              onImportFiles={
                folder && !folderNotFound ? () => emptyImportInputRef.current?.click() : undefined
              }
              onGenerateComfy={
                !starredView && folder && !folderNotFound
                  ? () => automationActions?.onRequestStart("comfy_run")
                  : undefined
              }
              items={items}
              filteredItems={filteredItems}
              models={models}
              filteredModels={filteredModels}
              filterEmptyState={query.filterEmptyState}
              onResetFilters={isFiltered ? handleResetAllFilters : undefined}
              onOpenGalleryItem={session.openGalleryItem}
              onOpenFocusItem={openFocusItem}
              onCardAction={cardActions.run}
              onCopyCaptionFailed={selectionActions.notifyCopyCaptionFailed}
              onOpenVideoProject={onOpenVideoProject}
              onOpenStudioProject={onOpenStudioProject}
              searchQuery={query.searchQuery}
              displayMode={displayMode}
              pictureSize={pictureSize}
              scrollHandleRef={galleryScrollRef}
              onVisibleRangeChange={handleVisibleRangeChange}
              fileDrop={fileDrop}
              showFolderOverview={showFolderOverview}
            />
          )}
        </div>
      </main>

      {((folder && !folderNotFound) || starredView) && !showFolderOverview && (
        <SelectionBarHost
          starredView={starredView}
          filteredItems={filteredItems}
          visiblePaths={visiblePaths}
          actions={selectionActions}
          automation={automationActions}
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
            if (files.length > 0) void onImportFiles(files);
          }}
        />
      )}
    </div>
  );
}
