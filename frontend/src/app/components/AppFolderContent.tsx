import { Button } from "@/shared/ui/Button";
import { useRef, useState, type ReactNode } from "react";
import { FolderErrorState } from "@/features/folder/components/FolderErrorState";
import { FolderLoadingState } from "@/features/folder/components/FolderLoadingState";
import { FolderGrid } from "@/features/folder/components/FolderGrid";
import type { FolderDropZone } from "@/features/folder/hooks/useFolderFileDrop";
import { Gallery } from "@/features/gallery/components/Gallery";
import { GalleryBadgeMenu } from "@/features/gallery/components/GalleryBadgeMenu";
import { GalleryDisplayMenu } from "@/features/gallery/components/GalleryDisplayMenu";
import { GalleryListHeader } from "@/features/gallery/components/GalleryListHeader";
import { ModelGrid } from "@/features/gallery/components/ModelGrid";
import { GalleryFileDropOverlay } from "@/features/gallery/components/GalleryFileDropOverlay";
import { GallerySelectionControls } from "@/features/gallery/components/GallerySelectionControls";
import { useGallerySelectionContext } from "@/features/gallery/context/GallerySelectionContext";
import { useGalleryListColumns } from "@/features/gallery/hooks/useGalleryListColumns";
import type { FilterEmptyState } from "@/features/gallery/lib/filters";
import type { FolderError } from "@/shared/api/http";
import {
  iconCheck,
  iconFolderOpen,
  iconImages,
  iconPencilLine,
  iconStar,
  iconTrash2,
} from "@/shared/icons";
import { STARRED_VIEW_KEY } from "@/shared/constants";
import { formatCount } from "@/shared/lib/format";
import { useUiSettings, useUpdateUiSettings } from "@/shared/preferences/uiPreferences";
import type { FolderResponse, GalleryDisplayMode, GalleryItem, Subfolder } from "@/shared/types";
import { classNames } from "@/shared/lib/classNames";
import { EmptyState } from "@/shared/ui/EmptyState";
import { SectionHeader } from "@/shared/ui/SectionHeader";
import { VideoProjectGrid } from "@/features/videoEditor/components/VideoProjectGrid";
import { useFolderEntrance } from "@/app/hooks/useFolderEntrance";
import { AppInitialLoading } from "./AppInitialLoading";

type AppFolderContentProps = {
  error: FolderError | null;
  loading: boolean;
  folder: FolderResponse | null;
  subfolders: Subfolder[];
  filteredSubfolders: Subfolder[];
  onNavigate: (path: string) => void;
  /** Set only while the open folder has no media and no subfolders. */
  onRenameFolder?: () => void;
  onDeleteFolder?: () => void;
  items: GalleryItem[];
  filteredItems: GalleryItem[];
  /** Model files, shown in their own section; opening one pages through the others. */
  models?: GalleryItem[];
  filteredModels?: GalleryItem[];
  filterEmptyState: FilterEmptyState;
  /** The search and filter summary, shown at the start of the Media header actions. */
  activeFilters?: ReactNode;
  onOpenGalleryItem: (path: string) => void;
  /** Opens a saved editor draft; the drafts section is left out without it. */
  onOpenVideoProject?: (projectPath: string) => void;
  searchQuery?: string;
  displayMode: GalleryDisplayMode;
  onDisplayModeChange: (value: GalleryDisplayMode) => void;
  fileDrop: FolderDropZone;
  /** The Starred gallery: its files come from every folder, so it has no folder sections. */
  starred?: boolean;
  /** Starred files in folders that cannot be read right now, left out of the listing. */
  unavailableStarredCount?: number;
};

export function AppFolderContent({
  error,
  loading,
  folder,
  subfolders,
  filteredSubfolders,
  onNavigate,
  onRenameFolder,
  onDeleteFolder,
  items,
  filteredItems,
  models = [],
  filteredModels = models,
  filterEmptyState,
  activeFilters,
  onOpenGalleryItem,
  onOpenVideoProject,
  searchQuery = "",
  displayMode,
  onDisplayModeChange,
  fileDrop,
  starred = false,
  unavailableStarredCount = 0,
}: AppFolderContentProps) {
  const { selectionMode, visibleSelectedCount } = useGallerySelectionContext();
  const { galleryCards } = useUiSettings();
  const updateUiSettings = useUpdateUiSettings();
  const showListHeader = displayMode === "list" && filteredItems.length > 0;
  // On the section, so the headings in its sticky header and the rows below share the widths.
  const [mediaSection, setMediaSection] = useState<HTMLElement | null>(null);
  const listColumns = useGalleryListColumns(mediaSection, filteredItems, showListHeader);
  const contentRef = useRef<HTMLDivElement>(null);
  // Keyed on loading too: a folder that shows its skeleton first enters when the content mounts.
  useFolderEntrance(contentRef, `${starred ? STARRED_VIEW_KEY : (folder?.path ?? "")}:${loading}`);
  const folderNotFound = error?.kind === "folder-not-found";
  const globalError = error?.kind === "other" ? error : null;
  const shown = starred || folder !== null;
  const dropEnabled = fileDrop.enabled && !starred;
  const showEmptyFolder = !error && items.length === 0 && models.length === 0;
  // A folder of models alone has nothing for the media section to say.
  const showMediaSection = items.length > 0 || models.length === 0;
  const showFilterEmptyState = !error && filteredItems.length === 0 && !showEmptyFolder;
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
            onDragOver={dropEnabled ? fileDrop.onDragOver : undefined}
            onDragLeave={dropEnabled ? fileDrop.onDragLeave : undefined}
            onDrop={dropEnabled ? fileDrop.onDrop : undefined}
          >
            <div ref={contentRef} className="gallery-drop-zone__content">
              {starred && unavailableStarredCount > 0 && (
                <p className="starred-unavailable" role="status">
                  {unavailableStarredCount === 1
                    ? "1 starred file is in a folder that can't be read right now."
                    : `${formatCount(unavailableStarredCount)} starred files are in folders that can't be read right now.`}
                </p>
              )}
              {folder && !folderNotFound && subfolders.length > 0 && (
                <FolderGrid
                  key={folder.path}
                  folderPath={folder.path}
                  folders={filteredSubfolders}
                  totalCount={subfolders.length}
                  onOpen={onNavigate}
                />
              )}
              {folder && !folderNotFound && onOpenVideoProject && (
                <VideoProjectGrid
                  folderPath={folder.path}
                  fingerprint={folder.fingerprint}
                  searchQuery={searchQuery}
                  onOpen={onOpenVideoProject}
                />
              )}
              {!folderNotFound && !starred && (
                <ModelGrid models={models} shown={filteredModels} onOpen={onOpenGalleryItem} />
              )}
              {!folderNotFound && showMediaSection && (
                <section
                  ref={setMediaSection}
                  className="gallery-section"
                  style={listColumns}
                  aria-label="Media"
                >
                  <SectionHeader
                    section="gallery"
                    icon={iconImages}
                    title="Media"
                    count={selectionMode ? visibleSelectedCount : filteredItems.length}
                    total={selectionMode ? filteredItems.length : items.length}
                    alwaysShowTotal={selectionMode}
                    countIcon={selectionMode ? iconCheck : undefined}
                    sticky
                    actions={
                      items.length > 0 ? (
                        <div className="gallery-section__actions">
                          {activeFilters}
                          {filteredItems.length > 0 && (
                            <GallerySelectionControls totalCount={filteredItems.length} />
                          )}
                          {displayMode !== "list" && (
                            <GalleryBadgeMenu
                              value={galleryCards.badges}
                              onChange={(badges) =>
                                updateUiSettings({ galleryCards: { ...galleryCards, badges } })
                              }
                            />
                          )}
                          <GalleryDisplayMenu value={displayMode} onChange={onDisplayModeChange} />
                        </div>
                      ) : undefined
                    }
                    below={
                      showListHeader ? (
                        <GalleryListHeader selectionMode={selectionMode} />
                      ) : undefined
                    }
                  />

                  {filteredItems.length > 0 ? (
                    <Gallery
                      items={filteredItems}
                      onSelect={onOpenGalleryItem}
                      displayMode={displayMode}
                      cardOptions={galleryCards}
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
                      icon={iconFolderOpen}
                      title="Empty folder"
                      description={emptyFolderDescription}
                      variant="muted"
                      action={
                        <>
                          {onRenameFolder && (
                            <Button icon={iconPencilLine} onClick={onRenameFolder}>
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
                    />
                  ) : null}
                </section>
              )}

              {error?.kind === "folder-not-found" && (
                <FolderErrorState error={error} folderPath={folder?.path} />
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
