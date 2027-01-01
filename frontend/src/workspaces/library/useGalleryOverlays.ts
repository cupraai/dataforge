import { isModel } from "@/entities/asset/model/itemKind";
import { useGalleryItemDialog } from "@/entities/navigation/useGalleryItemDialog";
import {
  useViewerFocusView,
  useViewerOpenIntent,
  useViewerStore,
} from "@/entities/navigation/viewerStore";
import type { GalleryItem } from "@/shared/types";

type UseGalleryOverlaysArgs = {
  images: GalleryItem[];
  filteredItems: GalleryItem[];
  folderResetToken: number;
};

/** Subscribes to viewer navigation state strictly for the open inspector/focus dialog. */
export function useGalleryOverlays({
  images,
  filteredItems,
  folderResetToken,
}: UseGalleryOverlaysArgs) {
  const savedFocusView = useViewerFocusView();
  const setFocusView = useViewerStore((state) => state.setFocusView);
  const setEditExpanded = useViewerStore((state) => state.setEditExpanded);
  const openIntent = useViewerOpenIntent();

  const {
    selectedPath,
    selectedIndex,
    dialogItems,
    closeGalleryItem,
    goToPrevious,
    goToNext,
    goToIndex,
  } = useGalleryItemDialog(images, filteredItems, folderResetToken);

  // A model has no media to expand, so it stays in the inspector whatever the saved layout.
  const focusView =
    savedFocusView && !(selectedIndex >= 0 && isModel(dialogItems[selectedIndex].file));

  return {
    selectedPath,
    selectedIndex,
    dialogItems,
    openIntent,
    closeGalleryItem,
    goToPrevious,
    goToNext,
    goToIndex,
    focusView,
    setFocusView,
    setEditExpanded,
  };
}
