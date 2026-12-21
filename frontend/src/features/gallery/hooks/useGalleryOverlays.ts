import { useCallback, useState } from "react";
import {
  galleryItemOpenOutcome,
  useGalleryItemDialog,
  type GalleryItemOpenOutcome,
} from "@/features/gallery/hooks/useGalleryItemDialog";
import type { InstructionKind } from "@/shared/api/folderInstructions";
import type { GalleryItem } from "@/shared/types";
import type { WorkspaceTransition } from "@/app/hooks/useWorkspaceTransitions";
import { readStored, writeStored } from "@/shared/lib/storage";
import { useChanged } from "@/shared/hooks/useChanged";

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
  const [instructionsOpen, setInstructionsOpen] = useState(false);
  const [instructionsTab, setInstructionsTab] = useState<InstructionKind>("sysprompt");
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

  if (useChanged(folderResetToken)) {
    setInstructionsOpen(false);
  }

  /** Decided before any transition, so a caller can say why nothing opened. */
  const openGalleryItem = useCallback(
    (path: string, mode?: GalleryItemOpenMode): GalleryItemOpenOutcome => {
      const outcome = galleryItemOpenOutcome(images, filteredItems, path);
      if (outcome !== "opened") return outcome;
      const open = () => {
        setInstructionsOpen(false);
        setOpenIntent(mode ? { mode } : null);
        openGalleryItemBase(path);
      };
      if (requestTransition) void requestTransition(open);
      else open();
      return outcome;
    },
    [filteredItems, images, openGalleryItemBase, requestTransition],
  );

  const openInstructions = useCallback(
    (tab: InstructionKind) => {
      const open = () => {
        setInstructionsTab(tab);
        setInstructionsOpen(true);
      };
      if (requestTransition) void requestTransition(open);
      else open();
    },
    [requestTransition],
  );

  const openSysPrompt = useCallback(() => openInstructions("sysprompt"), [openInstructions]);

  const closeInstructions = useCallback(() => setInstructionsOpen(false), []);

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
    openSysPrompt,
    openInstructions,
    closeInstructions,
    instructionsOpen,
    instructionsTab,
    focusView,
    setFocusView,
    editExpanded,
    setEditExpanded,
  };
}
