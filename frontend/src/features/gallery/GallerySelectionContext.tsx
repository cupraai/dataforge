import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { MediaTransferMode } from "@/entities/asset/api/media";
import type { GalleryCardAction, GalleryItem } from "@/shared/types";

/** Batch file operations the gallery selection bar and cards trigger; overlays stay above. */
export interface GallerySelectionBatchActions {
  busy: boolean;
  deleting: boolean;
  transferring: MediaTransferMode | null;
  canAct: boolean;
  openDeleteConfirm: () => void;
  openDeleteConfirmFor: (path: string) => void;
  notifyCopyCaptionFailed: () => void;
  startTransfer: (mode: MediaTransferMode) => void;
  startTransferFor: (path: string, mode: MediaTransferMode) => void;
}

/** GalleryCard must not subscribe: selectedPaths changes identity and re-renders the grid. */
export interface GallerySelectionValue {
  inspectedPath?: string | null;
  selectionMode: boolean;
  selectedPaths: ReadonlySet<string>;
  visibleSelectedPaths: ReadonlySet<string>;
  visibleSelectedCount: number;
  toggleSelectedPath: (path: string) => void;
  extendSelectionTo: (path: string) => void;
  clearSelectedPaths: () => void;
  selectAllPaths: () => void;
  invertSelectedPaths: () => void;
  onDeleted: (paths: string[]) => void | Promise<void>;
  onMoved: (paths: string[]) => void | Promise<void>;
  onCopied: () => void | Promise<void>;
  runCardAction: (action: GalleryCardAction, item: GalleryItem) => void;
  /** Every visible selected file is starred, so the selection's button unstars. */
  selectionStarred?: boolean;
  onStarSelection?: () => void;
  actions: GallerySelectionBatchActions;
}

const GallerySelectionContext = createContext<GallerySelectionValue | null>(null);

export function GallerySelectionProvider({
  children,
  ...value
}: GallerySelectionValue & { children: ReactNode }) {
  const {
    selectionMode,
    inspectedPath,
    selectedPaths,
    visibleSelectedPaths,
    visibleSelectedCount,
    toggleSelectedPath,
    extendSelectionTo,
    clearSelectedPaths,
    selectAllPaths,
    invertSelectedPaths,
    onDeleted,
    onMoved,
    onCopied,
    runCardAction,
    selectionStarred,
    onStarSelection,
    actions,
  } = value;

  const contextValue = useMemo<GallerySelectionValue>(
    () => ({
      selectionMode,
      inspectedPath,
      selectedPaths,
      visibleSelectedPaths,
      visibleSelectedCount,
      toggleSelectedPath,
      extendSelectionTo,
      clearSelectedPaths,
      selectAllPaths,
      invertSelectedPaths,
      onDeleted,
      onMoved,
      onCopied,
      runCardAction,
      selectionStarred,
      onStarSelection,
      actions,
    }),
    [
      selectionMode,
      inspectedPath,
      selectedPaths,
      visibleSelectedPaths,
      visibleSelectedCount,
      toggleSelectedPath,
      extendSelectionTo,
      clearSelectedPaths,
      selectAllPaths,
      invertSelectedPaths,
      onDeleted,
      onMoved,
      onCopied,
      runCardAction,
      selectionStarred,
      onStarSelection,
      actions,
    ],
  );

  return (
    <GallerySelectionContext.Provider value={contextValue}>
      {children}
    </GallerySelectionContext.Provider>
  );
}

export function useGallerySelectionContext(): GallerySelectionValue {
  const context = useContext(GallerySelectionContext);
  if (!context) {
    throw new Error("useGallerySelectionContext must be used within GallerySelectionProvider");
  }
  return context;
}
