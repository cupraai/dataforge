import { useCallback, useMemo, useRef, useState } from "react";
import { useHasActiveFilters, useHasActiveSearch } from "@/entities/folder/searchFilterStore";
import { useGalleryView } from "@/entities/folder/useGalleryView";
import { useInspectedPath } from "@/entities/navigation/viewerStore";
import type { AutomationActions } from "@/entities/operation/automationActions";
import { useUiSettings, useUpdateUiSettings } from "@/entities/preferences/uiPreferences";
import type { FolderDropZone } from "@/features/files/useFolderFileDrop";
import type { useGalleryQuery } from "@/features/gallery/hooks/useGalleryQuery";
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
import { DEFAULT_STARRED_SORT, STARRED_VIEW_KEY } from "@/shared/constants";
import type { FolderResponse, GalleryCardAction, GalleryItem, Subfolder } from "@/shared/types";
import { Strip } from "@/shared/ui/Strip";
import { AppFolderContent } from "@/workspaces/library/AppFolderContent";

interface LibraryWorkspaceProps {
  folder: FolderResponse | null;
  folderNotFound: boolean;
  folderIsEmpty: boolean;
  starredView: boolean;
  unavailableStarredCount: number;
  loading: boolean;
  error: FolderError | null;
  subfolders: Subfolder[];
  items: GalleryItem[];
  models: GalleryItem[];
  filteredModels: GalleryItem[];
  query: ReturnType<typeof useGalleryQuery>;
  fileDrop: FolderDropZone;
  onImportFiles: (files: File[]) => void | Promise<void>;
  selectionActions: GallerySelectionBatchActions;
  selectionStarred: boolean;
  onStarSelection: () => void;
  onCardAction: (action: GalleryCardAction, item: GalleryItem) => void;
  createFolderBusy: boolean;
  onCreateFolder: (() => void) | undefined;
  onRenameFolder: (() => void) | undefined;
  onDeleteFolder: (() => void) | undefined;
  onNavigate: (path?: string) => void;
  onOpenGalleryItem: (path: string) => void;
  onOpenFocusItem: (path: string) => void;
  onOpenVideoProject: (path: string) => void;
  onResetAllFilters: () => void;
  automationActions: AutomationActions | undefined;
}

/**
 * Library workspace owning the toolbar, strip bar, virtualized gallery scroller,
 * selection controls, and drag-drop/file-picker import controls.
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
  items,
  models,
  filteredModels,
  query,
  fileDrop,
  onImportFiles,
  selectionActions,
  selectionStarred,
  onStarSelection,
  onCardAction,
  createFolderBusy,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onNavigate,
  onOpenGalleryItem,
  onOpenFocusItem,
  onOpenVideoProject,
  onResetAllFilters,
  automationActions,
}: LibraryWorkspaceProps) {
  const { galleryCards, gallerySnowfall } = useUiSettings();
  const updateUiSettings = useUpdateUiSettings();
  const { pictureSize, setPictureSize } = usePictureSize();
  const { displayMode, setDisplayMode } = useGalleryView(
    starredView ? STARRED_VIEW_KEY : folder?.path,
  );
  const inspectedPath = useInspectedPath();
  const hasActiveSearch = useHasActiveSearch();
  const hasActiveFilters = useHasActiveFilters();
  const galleryScrollRef = useRef<GalleryScrollHandle>(null);
  const emptyImportInputRef = useRef<HTMLInputElement>(null);
  const [viewportRange, setViewportRange] = useState<readonly [number, number]>([0, 0]);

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

  const visiblePaths = useMemo(
    () => query.filteredItems.map((entry) => entry.file.path),
    [query.filteredItems],
  );

  const inspectedFilteredIndex = useMemo(() => {
    if (!inspectedPath) return null;
    const found = query.filteredItems.findIndex((entry) => entry.file.path === inspectedPath);
    return found >= 0 ? found : null;
  }, [inspectedPath, query.filteredItems]);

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
              displayMode={displayMode}
              onDisplayModeChange={setDisplayMode}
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
              windowRange={query.filteredItems.length > 0 ? viewportRange : undefined}
              activeIndex={inspectedFilteredIndex}
              height={26}
              label="Files in gallery order. Height is caption length, color is state."
              onSeek={handleStripSeek}
            />
          </div>
        </>
      )}

      <main className="main files__scroller">
        {gallerySnowfall && <GallerySnowfall />}
        <div className="main__inner">
          <AppFolderContent
            error={error}
            loading={loading}
            folder={folder}
            starred={starredView}
            unavailableStarredCount={unavailableStarredCount}
            subfolders={subfolders}
            onNavigate={onNavigate}
            onCreateFolder={
              folder && !folderNotFound && !createFolderBusy ? onCreateFolder : undefined
            }
            onRenameFolder={folderIsEmpty ? onRenameFolder : undefined}
            onDeleteFolder={folderIsEmpty ? onDeleteFolder : undefined}
            onImportFiles={
              folder && !folderNotFound ? () => emptyImportInputRef.current?.click() : undefined
            }
            onGenerateComfy={
              !starredView && folder && !folderNotFound
                ? () => automationActions?.onRequestStart("comfy_run")
                : undefined
            }
            items={items}
            filteredItems={query.filteredItems}
            models={models}
            filteredModels={filteredModels}
            filterEmptyState={query.filterEmptyState}
            onResetFilters={isFiltered ? onResetAllFilters : undefined}
            onOpenGalleryItem={onOpenGalleryItem}
            onOpenFocusItem={onOpenFocusItem}
            onCardAction={onCardAction}
            onCopyCaptionFailed={selectionActions.notifyCopyCaptionFailed}
            onOpenVideoProject={onOpenVideoProject}
            searchQuery={query.searchQuery}
            displayMode={displayMode}
            pictureSize={pictureSize}
            scrollHandleRef={galleryScrollRef}
            onVisibleRangeChange={handleVisibleRangeChange}
            fileDrop={fileDrop}
            showFolderOverview={showFolderOverview}
          />
        </div>
      </main>

      {(folder || starredView) && !showFolderOverview && (
        <GallerySelectionControls
          visiblePaths={visiblePaths}
          actions={selectionActions}
          selectionStarred={selectionStarred}
          onStarSelection={onStarSelection}
          automation={!starredView ? automationActions : undefined}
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
