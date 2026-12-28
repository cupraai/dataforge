import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { deleteMedia } from "@/entities/asset/api/media";
import { studioTakesKey } from "@/entities/project/studioTakes";
import { DeleteFilesDialog } from "@/features/files/DeleteFilesDialog";
import { useDeleteLeftoversNotice } from "@/features/files/useDeleteLeftoversNotice";
import { useDeleteUndoNotice } from "@/features/files/useDeleteUndoNotice";
import { formatApiError } from "@/shared/api/http";
import { useNotify } from "@/shared/notifications/notifications";
import type { StudioTake } from "@/shared/types";

interface DeleteTakeDialogProps {
  projectPath: string | null;
  take: StudioTake;
  onClose: () => void;
}

/** Deletes a take's file, as the gallery would, and what it was made with along with it. */
export function DeleteTakeDialog({ projectPath, take, onClose }: DeleteTakeDialogProps) {
  const queryClient = useQueryClient();
  const notify = useNotify();
  const notifyLeftovers = useDeleteLeftoversNotice();
  const notifyUndo = useDeleteUndoNotice();
  const [busy, setBusy] = useState(false);
  const { path, name } = take.item.file;
  const refresh = () => queryClient.invalidateQueries({ queryKey: studioTakesKey(projectPath) });

  const confirm = async () => {
    setBusy(true);
    try {
      const result = await deleteMedia(path);
      notifyLeftovers([result]);
      notifyUndo([result], refresh);
    } catch (error) {
      notify({ variant: "danger", message: `Could not delete ${name}: ${formatApiError(error)}` });
    }
    await refresh();
    onClose();
  };

  return (
    <DeleteFilesDialog
      paths={[path]}
      fileName={name}
      busy={busy}
      onConfirm={() => void confirm()}
      onCancel={onClose}
    />
  );
}
