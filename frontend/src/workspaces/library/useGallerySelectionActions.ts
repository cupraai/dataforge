import { createElement, useCallback, useMemo, useState } from "react";
import { deleteSelectedMedia, type MediaTransferMode } from "@/entities/asset/api/media";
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
  visibleSelectedPaths: ReadonlySet<string>;
  visibleSelectedCount: number;
  onDeleted: (paths: string[]) => void | Promise<void>;
  onMoved: (paths: string[]) => void | Promise<void>;
  onCopied: () => void | Promise<void>;
}

export function useGallerySelectionActions({
  currentFolder,
  visibleSelectedPaths,
  visibleSelectedCount,
  onDeleted,
  onMoved,
  onCopied,
}: UseGallerySelectionActionsOptions) {
  const notify = useNotify();
  const notifyDeleteLeftovers = useDeleteLeftoversNotice();
  const notifyDeleteUndo = useDeleteUndoNotice();
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  // Set by a card's own Delete; otherwise the confirm acts on the selection.
  const [deleteTarget, setDeleteTarget] = useState<ReadonlySet<string> | null>(null);
  const [deleting, setDeleting] = useState(false);
  const deletePaths = deleteTarget ?? visibleSelectedPaths;
  // Set by a card's own Move or Copy; otherwise the transfer acts on the selection.
  const [transferTarget, setTransferTarget] = useState<string | null>(null);

  const selectionPaths = useMemo(() => Array.from(visibleSelectedPaths), [visibleSelectedPaths]);
  const transferPaths = useMemo(
    () => (transferTarget ? [transferTarget] : selectionPaths),
    [selectionPaths, transferTarget],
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
    if (busy || visibleSelectedCount === 0) return;
    setDeleteTarget(null);
    setDeleteConfirmOpen(true);
  }, [busy, visibleSelectedCount]);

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
    setDeleteTarget(null);
  }, [deleting]);

  const notifyCopyCaptionFailed = useCallback(() => {
    notify({ variant: "danger", message: "Could not copy the caption." });
  }, [notify]);

  const confirmDelete = useCallback(async () => {
    const paths = Array.from(deletePaths);
    if (paths.length === 0 || deleting) return;

    setDeleting(true);

    try {
      const { succeeded, failed, responses } = await deleteSelectedMedia(paths);

      if (succeeded.length > 0) {
        await onDeleted(succeeded);
      }

      setDeleteConfirmOpen(false);
      setDeleteTarget(null);

      if (failed.length > 0) {
        notify({ variant: "danger", message: failureMessage("delete", failed) });
      }
      notifyDeleteLeftovers(responses);
      // onCopied refreshes the folder, which is all restored files need to show up again.
      notifyDeleteUndo(responses, onCopied);
    } finally {
      setDeleting(false);
    }
  }, [deleting, deletePaths, notify, notifyDeleteLeftovers, notifyDeleteUndo, onCopied, onDeleted]);

  const canAct = visibleSelectedCount > 0 && !busy;

  const startTransfer = useCallback(
    (mode: MediaTransferMode) => {
      setTransferTarget(null);
      openTransferPicker(mode, selectionPaths);
    },
    [openTransferPicker, selectionPaths],
  );

  const startTransferFor = useCallback(
    (path: string, mode: MediaTransferMode) => {
      if (busy) return;
      setTransferTarget(path);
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
            selectedCount: visibleSelectedCount,
            transferPath: transferTarget,
            transferPicker,
            overwritePrompt,
            transferring,
            deleteConfirmOpen,
            deletePaths,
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
      deletePaths,
      deleting,
      hasOpenSelectionOverlay,
      overwritePrompt,
      transfer.closeOverwritePrompt,
      transfer.closeTransferPicker,
      transfer.confirmOverwrite,
      transfer.selectDestination,
      transferOrigin,
      transferPicker,
      transferTarget,
      transferring,
      visibleSelectedCount,
    ],
  );
  const dismissSelectionOverlays = useCallback(() => {
    if (deleting || transferring !== null) return;
    transfer.closeTransferPicker();
    transfer.closeOverwritePrompt();
    cancelDeleteConfirm();
  }, [cancelDeleteConfirm, deleting, transfer, transferring]);
  useOverlaySlot(SelectionActionOverlaysSlot, overlayProps, {
    key: "selection-actions",
    onDismiss: dismissSelectionOverlays,
  });

  return useMemo(
    () => ({
      busy,
      deleting,
      transferring,
      canAct,
      openDeleteConfirm,
      openDeleteConfirmFor,
      notifyCopyCaptionFailed,
      startTransfer,
      startTransferFor,
    }),
    [
      busy,
      canAct,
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
