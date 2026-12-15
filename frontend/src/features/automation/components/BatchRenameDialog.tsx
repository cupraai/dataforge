import { Field, TextInput } from "@/shared/ui/Field";
import { jobTypeIconFor, jobTypeLabelFor } from "@/features/jobs/lib/jobMeta";
import { GuardedDialog } from "@/shared/ui/GuardedDialog";
import { useCallback, useId, useState } from "react";
import { CAPTION_SIDECAR_EXTENSION_LIST } from "@/shared/lib/captionSidecar";
import { DialogActions } from "@/shared/ui/Dialog";
import type { DialogScopeInfo } from "@/shared/ui/DialogScope";
import type { JobSettingsByType } from "@/features/automation/preferences/automationPreferences";

const INVALID_STEM_PATTERN = /[<>:"/\\|?*]/;
const START_NUMBER_PATTERN = /^\d+$/;

interface BatchRenameDialogProps {
  scope: DialogScopeInfo;
  initialSettings: JobSettingsByType["batch_rename"];
  busy?: boolean;
  /** Replaces the start label, as when the dialog edits a workflow step instead. */
  confirmLabel?: string;
  onConfirm: (stem: string, startNumber: number) => void;
  onCancel: () => void;
}

/** Digits wide enough for the highest number in the sequence, never fewer than three. */
function sequencePadding(itemCount: number, startNumber: number): number {
  return Math.max(3, String(Math.max(startNumber + itemCount - 1, startNumber)).length);
}

function sequenceName(stem: string, index: number, padding: number): string {
  return `${stem}_${String(index).padStart(padding, "0")}.png`;
}

export function BatchRenameDialog({
  scope,
  initialSettings,
  busy = false,
  confirmLabel,
  onConfirm,
  onCancel,
}: BatchRenameDialogProps) {
  const [stem, setStem] = useState(initialSettings.stem);
  // Held as text so the field can be emptied mid-edit instead of snapping back to 0.
  const [startNumber, setStartNumber] = useState(String(initialSettings.start_number));
  const [error, setError] = useState<string | null>(null);
  const exampleId = useId();
  const errorId = useId();

  const previewStem = stem.trim() || "mountain";
  const previewStart = START_NUMBER_PATTERN.test(startNumber.trim())
    ? Number(startNumber.trim())
    : 1;
  const { itemCount } = scope;
  const previewPadding = sequencePadding(itemCount, previewStart);
  const previewFirst = sequenceName(previewStem, previewStart, previewPadding);
  const previewLast = sequenceName(previewStem, previewStart + itemCount - 1, previewPadding);

  const handleConfirm = useCallback(() => {
    if (busy) return;

    const trimmed = stem.trim();
    if (!trimmed) {
      setError("Enter a name stem.");
      return;
    }
    if (INVALID_STEM_PATTERN.test(trimmed)) {
      setError("Name stem contains invalid characters.");
      return;
    }

    const trimmedStart = startNumber.trim();
    if (!START_NUMBER_PATTERN.test(trimmedStart)) {
      setError("Start number must be a whole number, 0 or higher.");
      return;
    }

    setError(null);
    onConfirm(trimmed, Number(trimmedStart));
  }, [busy, onConfirm, startNumber, stem]);

  return (
    <GuardedDialog
      unsavedChanges={
        stem !== initialSettings.stem || startNumber !== String(initialSettings.start_number)
      }
      scope={scope}
      icon={jobTypeIconFor("batch_rename")}
      title={jobTypeLabelFor("batch_rename")}
      description={
        <>
          Renames them in sequence. Caption sidecars ({CAPTION_SIDECAR_EXTENSION_LIST}) move with
          each file. This action cannot be undone.
        </>
      }
      panelClassName="batch-rename-dialog"
      busy={busy}
      onConfirm={handleConfirm}
      onClose={onCancel}
      describedById={error ? errorId : undefined}
      footer={
        <DialogActions
          confirmLabel={confirmLabel ?? "Rename"}
          busyLabel="Starting..."
          onCancel={onCancel}
        />
      }
    >
      <div className="field">
        <div className="field-row batch-rename-dialog__row">
          <Field label="Name stem">
            {(control) => (
              <TextInput
                {...control}
                aria-describedby={exampleId}
                value={stem}
                onChange={(event) => {
                  setStem(event.target.value);
                  setError(null);
                }}
                placeholder="e.g. mountain"
                spellCheck={false}
                autoComplete="off"
                disabled={busy}
              />
            )}
          </Field>
          <Field label="Start number">
            {(control) => (
              <TextInput
                {...control}
                aria-describedby={exampleId}
                type="number"
                value={startNumber}
                min={0}
                step={1}
                onChange={(event) => {
                  setStartNumber(event.target.value);
                  setError(null);
                }}
                autoComplete="off"
                disabled={busy}
              />
            )}
          </Field>
        </div>
        <p id={exampleId} className="field__hint">
          Example: <code>{previewFirst}</code>
          {itemCount > 1 && (
            <>
              {" to "}
              <code>{previewLast}</code>
            </>
          )}
        </p>
        {error && (
          <p id={errorId} className="dialog__error" role="alert">
            {error}
          </p>
        )}
      </div>
    </GuardedDialog>
  );
}
