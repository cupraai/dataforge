import { useQueryClient } from "@tanstack/react-query";
import { createElement, useCallback, useMemo, useState, type ComponentProps } from "react";
import { deleteFolder } from "@/entities/folder/api/folders";
import { FAVORITES_QUERY_KEY } from "@/entities/folder/useFolderFavorites";
import { forgetRecentFolder } from "@/entities/folder/folderPreferences";
import { DeleteFolderDialog } from "@/features/files/DeleteFolderDialog";
import { formatApiError } from "@/shared/api/http";
import { trashName } from "@/shared/lib/platform";
import { useNotify } from "@/shared/notifications/notifications";
import type { OverlayComponentProps } from "@/shared/overlays/overlayStore";
import { useOverlaySlot } from "@/shared/overlays/useOverlaySlot";

type DeleteFolderOverlayProps = ComponentProps<typeof DeleteFolderDialog> & OverlayComponentProps;

function DeleteFolderOverlay({ onClose: _onClose, ...props }: DeleteFolderOverlayProps) {
  return createElement(DeleteFolderDialog, props);
}

type UseDeleteFolderDialogOptions = {
  folderPath: string | undefined;
  folderLabel: string;
  /** Only while the open folder shows no media and no subfolders. */
  enabled: boolean;
  onDeleted: (parentPath: string) => Promise<void> | void;
};

export function useDeleteFolderDialog({
  folderPath,
  folderLabel,
  enabled,
  onDeleted,
}: UseDeleteFolderDialogOptions) {
  const notify = useNotify();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const openDialog = useCallback(() => {
    if (!enabled || !folderPath || busy) return;
    setOpen(true);
  }, [busy, enabled, folderPath]);

  const closeDialog = useCallback(() => {
    if (busy) return;
    setOpen(false);
  }, [busy]);

  const confirm = useCallback(async () => {
    if (!folderPath || busy) return;

    setBusy(true);

    try {
      const result = await deleteFolder(folderPath);
      setOpen(false);
      forgetRecentFolder(result.path);
      void queryClient.invalidateQueries({ queryKey: FAVORITES_QUERY_KEY });
      await onDeleted(result.parent);
      notify({
        variant: "success",
        message: result.deletes_to_trash
          ? `Moved folder ${folderLabel} to the ${trashName()}.`
          : `Deleted folder ${folderLabel}.`,
      });
    } catch (error: unknown) {
      // Closed even on failure: a 409 names what is left, and retrying would only fail again.
      setOpen(false);
      notify({ variant: "danger", message: formatApiError(error) });
    } finally {
      setBusy(false);
    }
  }, [busy, folderLabel, folderPath, notify, onDeleted, queryClient]);

  const overlayProps = useMemo(
    () =>
      open ? { folderPath, folderLabel, busy, onConfirm: confirm, onCancel: closeDialog } : null,
    [busy, closeDialog, confirm, folderLabel, folderPath, open],
  );
  useOverlaySlot(DeleteFolderOverlay, overlayProps, {
    key: "delete-folder",
    onDismiss: closeDialog,
  });

  return useMemo(
    () => ({
      busy,
      openDialog: enabled && folderPath ? openDialog : undefined,
    }),
    [busy, enabled, folderPath, openDialog],
  );
}
