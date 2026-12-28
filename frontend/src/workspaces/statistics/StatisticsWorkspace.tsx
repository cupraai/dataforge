import { lazy, Suspense, useCallback } from "react";
import { NO_GALLERY_FILTERS } from "@/entities/folder/galleryDisplayPreferences";
import type { GalleryRange, GallerySize } from "@/entities/folder/query";
import { useSearchFilterStore } from "@/entities/folder/searchFilterStore";
import { useGalleryView } from "@/entities/folder/useGalleryView";
import type { GalleryItem } from "@/shared/types";

const FolderStatisticsView = lazy(() =>
  import("@/workspaces/statistics/FolderStatisticsView").then((module) => ({
    default: module.FolderStatisticsView,
  })),
);

interface StatisticsWorkspaceProps {
  folderPath: string;
  items: GalleryItem[];
  filteredItems: readonly GalleryItem[];
  onOpenFiles: () => void;
  onOpenReview: () => void;
  onOpenItem: (path: string) => void;
}

/**
 * Self-composed Statistics workspace: applies picks straight to the shared folder view
 * and search/filter store instead of receiving filter callbacks from the app shell.
 */
export function StatisticsWorkspace({
  folderPath,
  items,
  filteredItems,
  onOpenFiles,
  onOpenReview,
  onOpenItem,
}: StatisticsWorkspaceProps) {
  const { setFilters } = useGalleryView(folderPath);
  const resetAllFilters = useCallback(() => {
    useSearchFilterStore.getState().clearPicks(folderPath);
    useSearchFilterStore.getState().setSearchQuery("");
    setFilters(NO_GALLERY_FILTERS);
  }, [folderPath, setFilters]);

  // Statistics cover the whole folder, so a pick shows its own files, not those of a filter in use.
  const showStatsPick = useCallback(
    (applyPick: () => void) => {
      resetAllFilters();
      applyPick();
      onOpenFiles();
    },
    [onOpenFiles, resetAllFilters],
  );

  const handleOpenItem = useCallback(
    (path: string) => {
      if (!filteredItems.some((item) => item.file.path === path)) resetAllFilters();
      onOpenFiles();
      onOpenItem(path);
    },
    [filteredItems, onOpenFiles, onOpenItem, resetAllFilters],
  );

  return (
    <Suspense fallback={null}>
      <FolderStatisticsView
        items={items}
        onOpenItem={handleOpenItem}
        onShowUncaptioned={() => showStatsPick(() => setFilters({ filter: "uncaptioned" }))}
        onOpenReview={onOpenReview}
        onSearchWord={(word) =>
          showStatsPick(() => useSearchFilterStore.getState().setSearchQuery(word))
        }
        onFilterRange={(axis, range: GalleryRange | null) =>
          showStatsPick(() =>
            setFilters((current) => {
              const nextRanges = { ...current.ranges };
              if (range) nextRanges[axis] = range;
              else delete nextRanges[axis];
              return { ranges: nextRanges };
            }),
          )
        }
        onFilterSize={(size: GallerySize | null) =>
          showStatsPick(() => useSearchFilterStore.getState().setSizeFilter(size, folderPath))
        }
        onFilterAspect={(label: string | null) =>
          showStatsPick(() => useSearchFilterStore.getState().setAspectFilter(label, folderPath))
        }
        onFilterExtension={(extension: string | null) =>
          showStatsPick(() =>
            useSearchFilterStore.getState().setExtensionFilter(extension, folderPath),
          )
        }
      />
    </Suspense>
  );
}
