import { useQueryClient } from "@tanstack/react-query";
import { createElement, useCallback, useMemo, useState, type ComponentProps } from "react";
import { renameFolder } from "@/entities/folder/api/folders";
import { FAVORITES_QUERY_KEY } from "@/entities/folder/useFolderFavorites";
import { forgetRecentFolder } from "@/entities/folder/folderPreferences";
import { formatApiError } from "@/shared/api/http";
import type { OverlayComponentProps } from "@/shared/overlays/overlayStore";
import { useOverlaySlot } from "@/shared/overlays/useOverlaySlot";
import { RenameDialog } from "@/shared/ui/RenameDialog";

type RenameFolderOverlayProps = ComponentProps<typeof RenameDialog> & OverlayComponentProps;

function RenameFolderOverlay({ onClose: _onClose, ...props }: RenameFolderOverlayProps) {
  return createElement(RenameDialog, props);
}

type UseRenameFolderDialogOptions = {
  folderPath: string | undefined;
  folderName: string;
  /** Only while the open folder shows no media and no subfolders. */
  enabled: boolean;
  onRenamed: (path: string) => Promise<void> | void;
};

export function useRenameFolderDialog({
  folderPath,
  folderName,
  enabled,
  onRenamed,
}: UseRenameFolderDialogOptions) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const openDialog = useCallback(() => {
    if (!enabled || !folderPath || busy) return;
    setError(null);
    setOpen(true);
  }, [busy, enabled, folderPath]);

  const closeDialog = useCallback(() => {
    if (busy) return;
    setOpen(false);
    setError(null);
  }, [busy]);

  const confirm = useCallback(
    async (name: string) => {
      if (!folderPath || busy) return;

      setBusy(true);
      setError(null);

      try {
        const result = await renameFolder(folderPath, name);
        setOpen(false);
        forgetRecentFolder(result.source);
        void queryClient.invalidateQueries({ queryKey: FAVORITES_QUERY_KEY });
        await onRenamed(result.destination);
      } catch (err) {
        setError(formatApiError(err));
      } finally {
        setBusy(false);
      }
    },
    [busy, folderPath, onRenamed, queryClient],
  );

  const overlayProps = useMemo(
    () =>
      open
        ? {
            title: "Rename folder",
            initialName: folderName,
            busy,
            error,
            onConfirm: confirm,
            onCancel: closeDialog,
          }
        : null,
    [busy, closeDialog, confirm, error, folderName, open],
  );
  useOverlaySlot(RenameFolderOverlay, overlayProps, {
    key: "rename-folder",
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
