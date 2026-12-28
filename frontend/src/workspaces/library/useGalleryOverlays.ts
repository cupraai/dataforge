import { useCallback } from "react";
import {
  galleryItemOpenOutcome,
  useGalleryItemDialog,
} from "@/entities/navigation/useGalleryItemDialog";
import type { GalleryItemOpenOutcome } from "@/entities/operation/automationActions";
import {
  useViewerEditExpanded,
  useViewerFocusView,
  useViewerOpenIntent,
  useViewerStore,
  type GalleryItemOpenMode,
} from "@/entities/navigation/viewerStore";
import type { GalleryItem } from "@/shared/types";
import type { WorkspaceTransition } from "@/shared/hooks/useWorkspaceTransitions";

type UseGalleryOverlaysArgs = {
  images: GalleryItem[];
  filteredItems: GalleryItem[];
  folderResetToken: number;
  requestTransition?: WorkspaceTransition;
};

export function useGalleryOverlays({
  images,
  filteredItems,
  folderResetToken,
  requestTransition,
}: UseGalleryOverlaysArgs) {
  const focusView = useViewerFocusView();
  const setFocusView = useViewerStore((state) => state.setFocusView);
  const editExpanded = useViewerEditExpanded();
  const setEditExpanded = useViewerStore((state) => state.setEditExpanded);
  const openIntent = useViewerOpenIntent();
  const setOpenIntent = useViewerStore((state) => state.setOpenIntent);

  const {
    selectedPath,
    selectedIndex,
    dialogItems,
    openGalleryItem: openGalleryItemBase,
    closeGalleryItem,
    goToPrevious,
    goToNext,
    goToIndex,
    removeGalleryItem,
    removeGalleryItems,
    renameGalleryItem,
  } = useGalleryItemDialog(images, filteredItems, folderResetToken);

  /** Decided before any transition, so a caller can say why nothing opened. */
  const openGalleryItem = useCallback(
    (path: string, mode?: GalleryItemOpenMode): GalleryItemOpenOutcome => {
      const outcome = galleryItemOpenOutcome(images, filteredItems, path);
      if (outcome !== "opened") return outcome;
      const open = () => {
        setOpenIntent(mode ? { mode } : null);
        openGalleryItemBase(path);
      };
      if (requestTransition) void requestTransition(open);
      else open();
      return outcome;
    },
    [filteredItems, images, openGalleryItemBase, requestTransition, setOpenIntent],
  );

  return {
    selectedPath,
    selectedIndex,
    dialogItems,
    openIntent,
    openGalleryItem,
    closeGalleryItem,
    goToPrevious,
    goToNext,
    goToIndex,
    removeGalleryItem,
    removeGalleryItems,
    renameGalleryItem,
    focusView,
    setFocusView,
    editExpanded,
    setEditExpanded,
  };
}
