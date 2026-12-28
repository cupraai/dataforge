import { useCallback, useMemo, useRef, useState, type RefObject } from "react";
import type { FolderError } from "@/shared/api/http";
import type { AutomationActions } from "@/entities/operation/automationActions";
import { useUiSettings, useUpdateUiSettings } from "@/entities/preferences/uiPreferences";
import { usePictureSize } from "@/features/gallery/hooks/usePictureSize";
import { GallerySelectionControls } from "@/features/gallery/GallerySelectionControls";
import { GallerySnowfall } from "@/features/gallery/GallerySnowfall";
import type { GalleryScrollHandle } from "@/features/gallery/lib/galleryScrollHandle";
import { galleryItemToStripTick } from "@/features/gallery/lib/stripTick";
import { Toolbar } from "@/features/gallery/Toolbar";
import { DEFAULT_STARRED_SORT } from "@/shared/constants";
import type { FolderResponse, GalleryItem, Subfolder } from "@/shared/types";
import { Strip } from "@/shared/ui/Strip";
import { AppFolderContent } from "@/workspaces/library/AppFolderContent";
import type { useGallerySession } from "@/workspaces/library/useGallerySession";
import type { useFolderFileDrop } from "@/features/files/useFolderFileDrop";

interface LibraryWorkspaceProps {
  mainRef: RefObject<HTMLElement | null>;
  folder: FolderResponse | null;
  folderNotFound: boolean;
  folderIsEmpty: boolean;
  starredView: boolean;
  unavailableStarredCount: number;
  loading: boolean;
  error: FolderError | null;
  subfolders: Subfolder[];
  items: GalleryItem[];
  gallery: ReturnType<typeof useGallerySession>;
  fileDrop: ReturnType<typeof useFolderFileDrop>;
  createFolderBusy: boolean;
  onCreateFolder: (() => void) | undefined;
  onRenameFolder: (() => void) | undefined;
  onDeleteFolder: (() => void) | undefined;
  onNavigate: (path?: string) => void;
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
  mainRef,
  folder,
  folderNotFound,
  folderIsEmpty,
  starredView,
  unavailableStarredCount,
  loading,
  error,
  subfolders,
  items,
  gallery,
  fileDrop,
  createFolderBusy,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onNavigate,
  onOpenFocusItem,
  onOpenVideoProject,
  onResetAllFilters,
  automationActions,
}: LibraryWorkspaceProps) {
  const { galleryCards, gallerySnowfall } = useUiSettings();
  const updateUiSettings = useUpdateUiSettings();
  const { pictureSize, setPictureSize } = usePictureSize();
  const galleryScrollRef = useRef<GalleryScrollHandle>(null);
  const emptyImportInputRef = useRef<HTMLInputElement>(null);
  const [viewportRange, setViewportRange] = useState<readonly [number, number]>([0, 0]);

  const { query } = gallery;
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
    !isFiltered;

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
              windowRange={query.filteredItems.length > 0 ? viewportRange : undefined}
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
            models={gallery.models}
            filteredModels={gallery.filteredModels}
            filterEmptyState={query.filterEmptyState}
            onResetFilters={isFiltered ? onResetAllFilters : undefined}
            onOpenGalleryItem={gallery.openGalleryItem}
            onOpenFocusItem={onOpenFocusItem}
            onOpenVideoProject={onOpenVideoProject}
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
            if (files.length > 0) void fileDrop.importFiles(files);
          }}
        />
      )}
    </div>
  );
}
