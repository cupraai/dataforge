import { TrashNote } from "@/entities/folder/ui/TrashNote";
import { trashName } from "@/shared/lib/platform";
import { ConfirmDialog } from "@/shared/ui/ConfirmDialog";

interface DeleteFolderDialogProps {
  folderPath: string | undefined;
  folderLabel: string;
  busy: boolean;
  onConfirm: () => Promise<void>;
  onCancel: () => void;
}

export function DeleteFolderDialog({
  folderPath,
  folderLabel,
  busy,
  onConfirm,
  onCancel,
}: DeleteFolderDialogProps) {
  return (
    <ConfirmDialog
      title="Delete this folder?"
      description={
        <>
          <strong>{folderLabel}</strong> is empty.{" "}
          <TrashNote folders={[folderPath]}>It goes to the {trashName()}.</TrashNote>
        </>
      }
      confirmLabel={busy ? "Deleting..." : "Delete"}
      confirmVariant="danger"
      busy={busy}
      onConfirm={() => {
        void onConfirm();
      }}
      onCancel={onCancel}
    />
  );
}
