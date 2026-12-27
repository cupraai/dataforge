import { useCallback, useState } from "react";
import {
  galleryItemOpenOutcome,
  useGalleryItemDialog,
  type GalleryItemOpenOutcome,
} from "@/features/gallery/hooks/useGalleryItemDialog";
import type { GalleryItem } from "@/shared/types";
import type { WorkspaceTransition } from "@/app/hooks/useWorkspaceTransitions";
import { readStored, writeStored } from "@/shared/lib/storage";

export type GalleryItemOpenMode = "edit" | "frame";

/** A new object per request, so asking again for the same mode is seen as a new request. */
export type GalleryItemOpenIntent = { mode: GalleryItemOpenMode };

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
  const [focusView, setFocusViewState] = useState(
    () => readStored("gallery-focus-view") === "true",
  );
  const setFocusView = useCallback((expanded: boolean) => {
    setFocusViewState(expanded);
    writeStored("gallery-focus-view", String(expanded));
  }, []);
  // Editing or capture expands a docked view for its duration without saving that layout.
  const [editExpanded, setEditExpanded] = useState(false);
  const [openIntent, setOpenIntent] = useState<GalleryItemOpenIntent | null>(null);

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
    [filteredItems, images, openGalleryItemBase, requestTransition],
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
