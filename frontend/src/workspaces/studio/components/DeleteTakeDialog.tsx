import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { deleteMedia } from "@/entities/asset/api/media";
import { studioTakesKey } from "@/entities/project/studioTakes";
import { DeleteFilesDialog } from "@/features/files/DeleteFilesDialog";
import { useDeleteLeftoversNotice } from "@/features/files/useDeleteLeftoversNotice";
import { useDeleteUndoNotice } from "@/features/files/useDeleteUndoNotice";
import { formatApiError } from "@/shared/api/http";
import { useNotify } from "@/shared/notifications/notifications";
import type { StudioReference, StudioTake } from "@/shared/types";
import { useStudio } from "@/workspaces/studio/hooks/studioContext";
import { takeFile } from "@/workspaces/studio/lib/takes";

interface DeleteTakeDialogProps {
  projectPath: string | null;
  take: StudioTake;
  /** The numbers of the prompts that use each reference, by its id. */
  uses: ReadonlyMap<string, readonly number[]>;
  onClose: () => void;
}

const inWords = new Intl.ListFormat("en", { type: "conjunction" });
/** More of them say less than their count. */
const MOST_NAMED = 3;

/** What the project loses along with a take that is one of its references. */
function lossOf({ name }: StudioReference, users: readonly number[]): string {
  if (users.length === 0) return `It is also the reference ${name}, which will miss its file.`;
  const who =
    users.length > MOST_NAMED
      ? `${users.length} prompts need`
      : users.length === 1
        ? `prompt ${users[0]} needs`
        : `prompts ${inWords.format(users.map(String))} need`;
  return `It is also the reference ${name}, which ${who} to be rendered.`;
}

/** Deletes a take's file, as the gallery would, and what it was made with along with it. */
export function DeleteTakeDialog({ projectPath, take, uses, onClose }: DeleteTakeDialogProps) {
  const { references } = useStudio();
  const queryClient = useQueryClient();
  const notify = useNotify();
  const notifyLeftovers = useDeleteLeftoversNotice();
  const notifyUndo = useDeleteUndoNotice();
  const [busy, setBusy] = useState(false);
  const { path, name } = take.item.file;
  const file = takeFile(take);
  const reference = references.find((entry) => entry.file === file);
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
      note={reference && lossOf(reference, uses.get(reference.id) ?? [])}
      busy={busy}
      onConfirm={() => void confirm()}
      onCancel={onClose}
    />
  );
}
