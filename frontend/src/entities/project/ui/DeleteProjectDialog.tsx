import { useState } from "react";
import { formatApiError } from "@/shared/api/http";
import { ConfirmDialog } from "@/shared/ui/ConfirmDialog";

interface DeleteProjectDialogProps {
  title: string;
  name: string;
  /** A sentence on what stays, after the one on what goes. */
  keeps: string;
  /** Deletes the project; a rejection stays in the dialog so it can be retried. */
  onDelete: () => Promise<void>;
  onClose: () => void;
}

export function DeleteProjectDialog({
  title,
  name,
  keeps,
  onDelete,
  onClose,
}: DeleteProjectDialogProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = () => {
    setBusy(true);
    setError(null);
    onDelete().catch((caught: unknown) => {
      setError(formatApiError(caught));
      setBusy(false);
    });
  };

  return (
    <ConfirmDialog
      title={title}
      description={
        <>
          Deletes the project <strong>{name}</strong> and closes the editor. {keeps}
          {error && <span className="dialog__error">{error}</span>}
        </>
      }
      confirmLabel="Delete project"
      confirmVariant="danger"
      busy={busy}
      onCancel={onClose}
      onConfirm={confirm}
    />
  );
}
