import { createElement, useCallback, useMemo, useState } from "react";
import { deleteSelectedMedia, type MediaTransferMode } from "@/entities/asset/api/media";
import { useSelectionStore } from "@/entities/asset/selectionStore";
import {
  SelectionActionOverlays,
  type SelectionActionOverlaysProps,
} from "@/features/files/SelectionActionOverlays";
import { useDeleteLeftoversNotice } from "@/features/files/useDeleteLeftoversNotice";
import { useDeleteUndoNotice } from "@/features/files/useDeleteUndoNotice";
import { useMediaTransfer } from "@/features/files/useMediaTransfer";
import {
  failureMessage,
  singleFileCopySuccessMessage,
  singleFileEmptyPreviewMessage,
} from "@/entities/asset/mediaActionMessages";
import { parentFolderPath } from "@/shared/lib/folderPath";
import { useNotify } from "@/shared/notifications/notifications";
import type { OverlayComponentProps } from "@/shared/overlays/overlayStore";
import { useOverlaySlot } from "@/shared/overlays/useOverlaySlot";

type SelectionActionOverlaysSlotProps = SelectionActionOverlaysProps & OverlayComponentProps;

function SelectionActionOverlaysSlot({
  onClose: _onClose,
  ...props
}: SelectionActionOverlaysSlotProps) {
  return createElement(SelectionActionOverlays, props);
}

interface UseGallerySelectionActionsOptions {
  /** Without one, as in the Starred gallery, the picker starts at the first file's folder. */
  currentFolder: string | undefined;
  /** Visible paths in gallery order; selected paths are read on demand from `useSelectionStore`. */
  visiblePaths: readonly string[];
  onDeleted: (paths: string[]) => void | Promise<void>;
  onMoved: (paths: string[]) => void | Promise<void>;
  onCopied: () => void | Promise<void>;
  /** Unique overlay slot key so simultaneous hook instances never collide. */
  overlayKey?: string;
}

function visibleSelectedPathsFrom(visiblePaths: readonly string[]): string[] {
  const selected = useSelectionStore.getState().selectedPaths;
  if (selected.size === 0) return [];
  const result: string[] = [];
  for (const path of visiblePaths) {
    if (selected.has(path)) result.push(path);
  }
  return result;
}

const EMPTY_PATHS: ReadonlySet<string> = new Set();

export function useGallerySelectionActions({
  currentFolder,
  visiblePaths,
  onDeleted,
  onMoved,
  onCopied,
  overlayKey = "selection-actions",
}: UseGallerySelectionActionsOptions) {
  const notify = useNotify();
  const notifyDeleteLeftovers = useDeleteLeftoversNotice();
  const notifyDeleteUndo = useDeleteUndoNotice();
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  // Snapshotted when opening so dialogs act on the files shown at confirmation time.
  const [deleteTarget, setDeleteTarget] = useState<ReadonlySet<string>>(EMPTY_PATHS);
  const [deleting, setDeleting] = useState(false);
  // Set by a card's own Move or Copy; otherwise the transfer acts on the snapshotted selection.
  const [transferTarget, setTransferTarget] = useState<string | null>(null);
  const [transferSelection, setTransferSelection] = useState<readonly string[]>([]);

  const transferPaths = useMemo(
    () => (transferTarget ? [transferTarget] : transferSelection),
    [transferSelection, transferTarget],
  );

  const transferOrigin =
    currentFolder ?? (transferPaths[0] ? parentFolderPath(transferPaths[0]) : undefined);

  const transfer = useMediaTransfer({
    paths: transferPaths,
    onMoved,
    onCopied,
    emptyPreviewMessage: transferTarget ? singleFileEmptyPreviewMessage : undefined,
    copySuccessMessage: transferTarget ? singleFileCopySuccessMessage : undefined,
  });

  const { transferPicker, overwritePrompt, transferring, openTransferPicker } = transfer;
  const busy = deleting || transferring !== null;

  const openDeleteConfirm = useCallback(() => {
    const selected = visibleSelectedPathsFrom(visiblePaths);
    if (busy || selected.length === 0) return;
    setDeleteTarget(new Set(selected));
    setDeleteConfirmOpen(true);
  }, [busy, visiblePaths]);

  const openDeleteConfirmFor = useCallback(
    (path: string) => {
      if (busy) return;
      setDeleteTarget(new Set([path]));
      setDeleteConfirmOpen(true);
    },
    [busy],
  );

  const cancelDeleteConfirm = useCallback(() => {
    if (deleting) return;
    setDeleteConfirmOpen(false);
    setDeleteTarget(EMPTY_PATHS);
  }, [deleting]);

  const notifyCopyCaptionFailed = useCallback(() => {
    notify({ variant: "danger", message: "Could not copy the caption." });
  }, [notify]);

  const confirmDelete = useCallback(async () => {
    const paths = Array.from(deleteTarget);
    if (paths.length === 0 || deleting) return;

    setDeleting(true);

    try {
      const { succeeded, failed, responses } = await deleteSelectedMedia(paths);

      if (succeeded.length > 0) {
        await onDeleted(succeeded);
      }

      setDeleteConfirmOpen(false);
      setDeleteTarget(EMPTY_PATHS);

      if (failed.length > 0) {
        notify({ variant: "danger", message: failureMessage("delete", failed) });
      }
      notifyDeleteLeftovers(responses);
      // onCopied refreshes the folder, which is all restored files need to show up again.
      notifyDeleteUndo(responses, onCopied);
    } finally {
      setDeleting(false);
    }
  }, [
    deleting,
    deleteTarget,
    notify,
    notifyDeleteLeftovers,
    notifyDeleteUndo,
    onCopied,
    onDeleted,
  ]);

  const startTransfer = useCallback(
    (mode: MediaTransferMode) => {
      const selected = visibleSelectedPathsFrom(visiblePaths);
      setTransferTarget(null);
      setTransferSelection(selected);
      openTransferPicker(mode, selected);
    },
    [openTransferPicker, visiblePaths],
  );

  const startTransferFor = useCallback(
    (path: string, mode: MediaTransferMode) => {
      if (busy) return;
      setTransferTarget(path);
      setTransferSelection([]);
      openTransferPicker(mode, [path]);
    },
    [busy, openTransferPicker],
  );

  const hasOpenSelectionOverlay = Boolean(transferPicker || overwritePrompt || deleteConfirmOpen);
  const overlayProps = useMemo<SelectionActionOverlaysProps | null>(
    () =>
      hasOpenSelectionOverlay
        ? {
            currentFolder: transferOrigin,
            selectedCount: transferPaths.length,
            transferPath: transferTarget,
            transferPicker,
            overwritePrompt,
            transferring,
            deleteConfirmOpen,
            deletePaths: deleteTarget,
            deleting,
            onCloseTransferPicker: transfer.closeTransferPicker,
            onSelectDestination: transfer.selectDestination,
            onConfirmOverwrite: transfer.confirmOverwrite,
            onCloseOverwritePrompt: transfer.closeOverwritePrompt,
            onConfirmDelete: confirmDelete,
            onCancelDelete: cancelDeleteConfirm,
          }
        : null,
    [
      cancelDeleteConfirm,
      confirmDelete,
      deleteConfirmOpen,
      deleteTarget,
      deleting,
      hasOpenSelectionOverlay,
      overwritePrompt,
      transfer.closeOverwritePrompt,
      transfer.closeTransferPicker,
      transfer.confirmOverwrite,
      transfer.selectDestination,
      transferOrigin,
      transferPaths.length,
      transferPicker,
      transferTarget,
      transferring,
    ],
  );
  const dismissSelectionOverlays = useCallback(() => {
    if (deleting || transferring !== null) return;
    transfer.closeTransferPicker();
    transfer.closeOverwritePrompt();
    cancelDeleteConfirm();
  }, [cancelDeleteConfirm, deleting, transfer, transferring]);
  useOverlaySlot(SelectionActionOverlaysSlot, overlayProps, {
    key: overlayKey,
    onDismiss: dismissSelectionOverlays,
  });

  return useMemo(
    () => ({
      busy,
      deleting,
      transferring,
      openDeleteConfirm,
      openDeleteConfirmFor,
      notifyCopyCaptionFailed,
      startTransfer,
      startTransferFor,
    }),
    [
      busy,
      deleting,
      notifyCopyCaptionFailed,
      openDeleteConfirm,
      openDeleteConfirmFor,
      startTransfer,
      startTransferFor,
      transferring,
    ],
  );
}

export type GallerySelectionActions = ReturnType<typeof useGallerySelectionActions>;
