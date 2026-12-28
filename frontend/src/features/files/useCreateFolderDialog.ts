import { createElement, useCallback, useMemo, useState, type ComponentProps } from "react";
import { createFolder } from "@/entities/folder/api/folders";
import { CreateFolderDialog } from "@/features/files/CreateFolderDialog";
import { formatApiError } from "@/shared/api/http";
import type { OverlayComponentProps } from "@/shared/overlays/overlayStore";
import { useOverlaySlot } from "@/shared/overlays/useOverlaySlot";

type CreateFolderDialogOverlayProps = ComponentProps<typeof CreateFolderDialog> &
  OverlayComponentProps;

function CreateFolderDialogOverlay({
  onClose: _onClose,
  ...props
}: CreateFolderDialogOverlayProps) {
  return createElement(CreateFolderDialog, props);
}

type UseCreateFolderDialogOptions = {
  parentFolder: string | undefined;
  parentLabel: string;
  enabled: boolean;
  onCreated: (path: string) => Promise<void> | void;
};

export function useCreateFolderDialog({
  parentFolder,
  parentLabel,
  enabled,
  onCreated,
}: UseCreateFolderDialogOptions) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const openDialog = useCallback(() => {
    if (!enabled || !parentFolder) return;
    setError(null);
    setOpen(true);
  }, [enabled, parentFolder]);

  const closeDialog = useCallback(() => {
    if (busy) return;
    setOpen(false);
    setError(null);
  }, [busy]);

  const confirm = useCallback(
    async (name: string) => {
      if (!parentFolder || busy) return;

      setBusy(true);
      setError(null);

      try {
        const created = await createFolder(parentFolder, name);
        setOpen(false);
        await onCreated(created.path);
      } catch (err) {
        setError(formatApiError(err));
      } finally {
        setBusy(false);
      }
    },
    [busy, onCreated, parentFolder],
  );

  const overlayProps = useMemo(
    () => (open ? { parentLabel, busy, error, onConfirm: confirm, onCancel: closeDialog } : null),
    [busy, closeDialog, confirm, error, open, parentLabel],
  );
  useOverlaySlot(CreateFolderDialogOverlay, overlayProps, {
    key: "create-folder",
    onDismiss: closeDialog,
  });

  return {
    busy,
    openDialog,
  };
}
