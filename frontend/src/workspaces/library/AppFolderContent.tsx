import { useRef, type Ref } from "react";
import { FolderErrorState } from "@/workspaces/library/FolderErrorState";
import { FolderLoadingState } from "@/workspaces/library/FolderLoadingState";
import { FolderNoteBanner } from "@/features/files/FolderNoteBanner";
import { FolderOverview } from "@/workspaces/library/FolderOverview";
import type { FolderDropZone } from "@/features/files/useFolderFileDrop";
import { Gallery } from "@/features/gallery/Gallery";
import { GalleryFileDropOverlay } from "@/features/files/GalleryFileDropOverlay";
import { GalleryListHeader } from "@/features/gallery/GalleryListHeader";
import { hasDurations } from "@/features/gallery/lib/listRowCells";
import { GalleryShelf } from "@/features/gallery/GalleryShelf";
import { PICTURE_SIZE_DEFAULT } from "@/features/gallery/hooks/usePictureSize";
import type { FilterEmptyState } from "@/entities/folder/filters";
import type { GalleryScrollHandle } from "@/features/gallery/lib/galleryScrollHandle";
import type { FolderError } from "@/shared/api/http";
import {
  iconWorkflow,
  iconTextCursorInput,
  iconStar,
  iconTrash2,
  iconImport,
} from "@/shared/icons";
import { STARRED_VIEW_KEY } from "@/shared/constants";
import { formatCount } from "@/shared/lib/format";
import { useUiSettings } from "@/entities/preferences/uiPreferences";
import type {
  FolderResponse,
  GalleryCardAction,
  GalleryDisplayMode,
  GalleryItem,
  Subfolder,
} from "@/shared/types";
import { classNames } from "@/shared/lib/classNames";
import { Button } from "@/shared/ui/Button";
import { EmptyState } from "@/shared/ui/EmptyState";
import { useFolderEntrance } from "@/workspaces/library/useFolderEntrance";
import { AppInitialLoading } from "./AppInitialLoading";

type AppFolderContentProps = {
  error: FolderError | null;
  loading: boolean;
  folder: FolderResponse | null;
  subfolders: Subfolder[];
  onNavigate: (path: string) => void;
  onCreateFolder?: () => void;
  /** Set only while the open folder has no media and no subfolders. */
  onRenameFolder?: () => void;
  onDeleteFolder?: () => void;
  onImportFiles?: () => void;
  onGenerateComfy?: () => void;
  items: GalleryItem[];
  filteredItems: GalleryItem[];
  /** Model files, shown in the shelf; opening one pages through the others. */
  models?: GalleryItem[];
  filteredModels?: GalleryItem[];
  filterEmptyState: FilterEmptyState;
  onResetFilters?: () => void;
  onOpenGalleryItem: (path: string) => void;
  onOpenFocusItem?: (path: string) => void;
  onCardAction?: (action: GalleryCardAction, item: GalleryItem) => void;
  onCopyCaptionFailed?: () => void;
  /** Opens a saved editor draft; drafts stay hidden without it. */
  onOpenVideoProject?: (projectPath: string) => void;
  onOpenStudioProject?: (projectPath: string) => void;
  searchQuery?: string;
  displayMode: GalleryDisplayMode;
  pictureSize?: number;
  scrollHandleRef?: Ref<GalleryScrollHandle>;
  onVisibleRangeChange?: (range: readonly [number, number]) => void;
  fileDrop: FolderDropZone;
  /** The Starred gallery: its files come from every folder, so it has no folder sections. */
  starred?: boolean;
  /** Starred files in folders that cannot be read right now, left out of the listing. */
  unavailableStarredCount?: number;
  /** True when the folder only contains subfolders and no search is active. */
  showFolderOverview?: boolean;
};

export function AppFolderContent({
  error,
  loading,
  folder,
  subfolders,
  onNavigate,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onImportFiles,
  onGenerateComfy,
  items,
  filteredItems,
  models = [],
  filteredModels = models,
  filterEmptyState,
  onResetFilters,
  onOpenGalleryItem,
  onOpenFocusItem,
  onCardAction,
  onCopyCaptionFailed,
  onOpenVideoProject,
  onOpenStudioProject,
  searchQuery = "",
  displayMode,
  pictureSize = PICTURE_SIZE_DEFAULT,
  scrollHandleRef,
  onVisibleRangeChange,
  fileDrop,
  starred = false,
  unavailableStarredCount = 0,
  showFolderOverview = false,
}: AppFolderContentProps) {
  const { galleryCards } = useUiSettings();
  const contentRef = useRef<HTMLDivElement>(null);
  // Keyed on loading too: a folder that shows its skeleton first enters when the content mounts.
  useFolderEntrance(contentRef, `${starred ? STARRED_VIEW_KEY : (folder?.path ?? "")}:${loading}`);
  const folderNotFound = error?.kind === "folder-not-found";
  const globalError = error?.kind === "other" ? error : null;
  const shown = starred || folder !== null;
  const dropEnabled = fileDrop.enabled && !starred;
  const showEmptyFolder = !error && items.length === 0 && models.length === 0;
  const showMediaSection = items.length > 0 || models.length === 0;
  const showFilterEmptyState = !error && filteredItems.length === 0 && !showEmptyFolder;
  const showListHeader = displayMode === "list" && filteredItems.length > 0;
  const emptyFolderDescription =
    subfolders.length > 0
      ? "This folder has no supported image, video, or audio files. Drop compatible files here to import them."
      : "This folder has no subfolders or supported image, video, or audio files. Drop compatible files here to import them.";

  return (
    <>
      {globalError && <FolderErrorState error={globalError} />}

      {loading && !shown && <AppInitialLoading />}

      {shown &&
        (loading ? (
          <FolderLoadingState />
        ) : (
          <div
            className={classNames(
              "gallery-drop-zone",
              dropEnabled && fileDrop.active && "gallery-drop-zone--active",
            )}
            onDragEnter={dropEnabled ? fileDrop.onDragEnter : undefined}
            onDragOver={fileDrop.onDragOver}
            onDragLeave={dropEnabled ? fileDrop.onDragLeave : undefined}
            onDrop={fileDrop.onDrop}
          >
            <div ref={contentRef} className="gallery-drop-zone__content">
              {showFolderOverview && folder && !folderNotFound ? (
                <FolderOverview
                  folders={subfolders}
                  onOpen={onNavigate}
                  onCreateFolder={onCreateFolder}
                />
              ) : (
                <>
                  {!folderNotFound && (
                    <div className="gallery-head">
                      {starred && unavailableStarredCount > 0 && (
                        <p className="starred-unavailable" role="status">
                          {unavailableStarredCount === 1
                            ? "1 starred file is in a folder that can't be read right now."
                            : `${formatCount(unavailableStarredCount)} starred files are in folders that can't be read right now.`}
                        </p>
                      )}
                      {folder?.note && !starred && !showFilterEmptyState && (
                        <FolderNoteBanner folderPath={folder.path} note={folder.note} />
                      )}
                      {!starred && (
                        <GalleryShelf
                          folderPath={folder?.path}
                          revision={folder?.revision}
                          subfolders={subfolders}
                          models={models}
                          filteredModels={filteredModels}
                          searchQuery={searchQuery}
                          onOpenFolder={onNavigate}
                          onOpenVideoProject={onOpenVideoProject}
                          onOpenStudioProject={onOpenStudioProject}
                          onOpenModel={onOpenGalleryItem}
                        />
                      )}
                    </div>
                  )}

                  {!folderNotFound && showMediaSection && (
                    <section className="gallery-section" aria-label="Media">
                      {showListHeader && <GalleryListHeader timed={hasDurations(filteredItems)} />}

                      {filteredItems.length > 0 ? (
                        <Gallery
                          items={filteredItems}
                          onSelect={onOpenGalleryItem}
                          onOpenFocus={onOpenFocusItem}
                          displayMode={displayMode}
                          cardOptions={galleryCards}
                          pictureSize={pictureSize}
                          scrollHandleRef={scrollHandleRef}
                          onVisibleRangeChange={onVisibleRangeChange}
                          onCardAction={onCardAction}
                          onCopyCaptionFailed={onCopyCaptionFailed}
                        />
                      ) : showEmptyFolder && starred ? (
                        <EmptyState
                          icon={iconStar}
                          title="No starred files yet"
                          description="Star a file with the star on its card, in the inspector, or with S while viewing it. Starred files from every folder gather here."
                          variant="muted"
                        />
                      ) : showEmptyFolder ? (
                        <EmptyState
                          buddy="empty-folder"
                          title="This folder is empty"
                          description={emptyFolderDescription}
                          variant="muted"
                          action={
                            <>
                              {onImportFiles && (
                                <Button variant="primary" icon={iconImport} onClick={onImportFiles}>
                                  Import files
                                </Button>
                              )}
                              {onGenerateComfy && (
                                <Button icon={iconWorkflow} onClick={onGenerateComfy}>
                                  Generate with ComfyUI
                                </Button>
                              )}
                              {onRenameFolder && (
                                <Button icon={iconTextCursorInput} onClick={onRenameFolder}>
                                  Rename folder
                                </Button>
                              )}
                              {onDeleteFolder && (
                                <Button icon={iconTrash2} onClick={onDeleteFolder}>
                                  Delete folder
                                </Button>
                              )}
                            </>
                          }
                        />
                      ) : showFilterEmptyState ? (
                        <EmptyState
                          icon={filterEmptyState.icon}
                          title={filterEmptyState.title}
                          description={filterEmptyState.description}
                          variant={filterEmptyState.variant}
                          action={
                            onResetFilters ? (
                              <Button onClick={onResetFilters}>Reset filters</Button>
                            ) : undefined
                          }
                        />
                      ) : null}
                    </section>
                  )}

                  {error?.kind === "folder-not-found" && (
                    <FolderErrorState
                      error={error}
                      folderPath={folder?.path}
                      onNavigate={onNavigate}
                    />
                  )}
                </>
              )}
            </div>

            {dropEnabled && (
              <GalleryFileDropOverlay
                visible={fileDrop.active}
                folderLabel={fileDrop.folderLabel}
              />
            )}
          </div>
        ))}
    </>
  );
}
