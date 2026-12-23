import { Field, TextInput } from "@/shared/ui/Field";
import { GuardedDialog } from "@/shared/ui/GuardedDialog";
import { useCallback, useRef, useState } from "react";
import { DialogActions } from "@/shared/ui/Dialog";

interface CreateFolderDialogProps {
  parentLabel: string;
  busy?: boolean;
  error?: string | null;
  onConfirm: (name: string) => void;
  onCancel: () => void;
}

export function CreateFolderDialog({
  parentLabel,
  busy = false,
  error = null,
  onConfirm,
  onCancel,
}: CreateFolderDialogProps) {
  const [name, setName] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const trimmedName = name.trim();
  const canSubmit = trimmedName.length > 0;

  const handleConfirm = useCallback(() => {
    if (busy || !canSubmit) return;
    onConfirm(trimmedName);
  }, [busy, canSubmit, onConfirm, trimmedName]);

  return (
    <GuardedDialog
      confirmDisabled={!canSubmit}
      unsavedChanges={name !== ""}
      title="New folder"
      busy={busy}
      onConfirm={handleConfirm}
      onClose={onCancel}
      initialFocusRef={inputRef}
      footer={<DialogActions confirmLabel="Create" busyLabel="Creating..." onCancel={onCancel} />}
    >
      <Field label="Name" hint={`In ${parentLabel}`} error={error}>
        {(control) => (
          <TextInput
            {...control}
            ref={inputRef}
            value={name}
            onChange={(event) => setName(event.target.value)}
            disabled={busy}
            autoComplete="off"
            spellCheck={false}
          />
        )}
      </Field>
    </GuardedDialog>
  );
}
