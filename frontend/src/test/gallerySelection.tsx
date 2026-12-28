import type { ReactElement, ReactNode } from "react";
import {
  GallerySelectionProvider,
  type GallerySelectionBatchActions,
  type GallerySelectionValue,
} from "@/features/gallery/GallerySelectionContext";
import { GallerySelectionHarness } from "./GallerySelectionHarness";

const noop = () => {};

/** Inert stand-in for consumers that never touch the batch actions. */
const stubActions: GallerySelectionBatchActions = {
  busy: false,
  deleting: false,
  transferring: null,
  canAct: false,
  openDeleteConfirm: noop,
  openDeleteConfirmFor: noop,
  notifyCopyCaptionFailed: noop,
  startTransfer: noop,
  startTransferFor: noop,
};

function baseValue(overrides: Partial<GallerySelectionValue>): GallerySelectionValue {
  return {
    selectionMode: false,
    selectedPaths: new Set(),
    visibleSelectedPaths: new Set(),
    visibleSelectedCount: 0,
    toggleSelectedPath: noop,
    extendSelectionTo: noop,
    clearSelectedPaths: noop,
    selectAllPaths: noop,
    invertSelectedPaths: noop,
    onDeleted: noop,
    onMoved: noop,
    onCopied: noop,
    runCardAction: noop,
    actions: stubActions,
    ...overrides,
  };
}

export function withGallerySelection(
  children: ReactNode,
  overrides: Partial<GallerySelectionValue> = {},
): ReactElement {
  return <GallerySelectionProvider {...baseValue(overrides)}>{children}</GallerySelectionProvider>;
}

export function withGallerySelectionActions(
  children: ReactNode,
  overrides: Partial<GallerySelectionValue> = {},
  { currentFolder }: { currentFolder: string },
): ReactElement {
  return (
    <GallerySelectionHarness value={baseValue(overrides)} currentFolder={currentFolder}>
      {children}
    </GallerySelectionHarness>
  );
}
