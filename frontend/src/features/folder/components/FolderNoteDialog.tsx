import { Field, TextArea } from "@/shared/ui/Field";
import { GuardedDialog } from "@/shared/ui/GuardedDialog";
import { useCallback, useRef, useState } from "react";
import { useSaveFolderNote } from "@/features/folder/hooks/useSaveFolderNote";
import { formatApiError } from "@/shared/api/http";
import { DialogActions } from "@/shared/ui/Dialog";

interface FolderNoteDialogProps {
  folderPath: string;
  /** The folder's current note; blank when adding one. */
  initialText: string;
  onClose: () => void;
}

export function FolderNoteDialog({ folderPath, initialText, onClose }: FolderNoteDialogProps) {
  const [text, setText] = useState(initialText);
  const save = useSaveFolderNote();
  const textRef = useRef<HTMLTextAreaElement>(null);
  const adding = initialText === "";
  const busy = save.isPending;
  const trimmed = text.trim();
  const canSave = adding ? trimmed !== "" : trimmed !== initialText.trim();

  const handleConfirm = useCallback(() => {
    if (busy || !canSave) return;
    save.mutate({ path: folderPath, text }, { onSuccess: onClose });
  }, [busy, canSave, folderPath, onClose, save, text]);

  return (
    <GuardedDialog
      confirmDisabled={!canSave}
      unsavedChanges={text !== initialText}
      title="Folder note"
      busy={busy}
      onConfirm={handleConfirm}
      onClose={onClose}
      initialFocusRef={textRef}
      footer={<DialogActions confirmLabel="Save" busyLabel="Saving..." onCancel={onClose} />}
    >
      <Field
        label="Note"
        hint={adding ? undefined : "Saving an empty note removes it."}
        error={save.error ? formatApiError(save.error) : undefined}
      >
        {(control) => (
          <TextArea
            {...control}
            ref={textRef}
            placeholder="Shown above the gallery"
            value={text}
            onChange={(event) => setText(event.target.value)}
            rows={5}
            disabled={busy}
          />
        )}
      </Field>
    </GuardedDialog>
  );
}
