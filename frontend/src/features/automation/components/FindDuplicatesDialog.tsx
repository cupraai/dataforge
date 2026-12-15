import { GuardedDialog } from "@/shared/ui/GuardedDialog";
import { jobTypeIconFor, jobTypeLabelFor } from "@/features/jobs/lib/jobMeta";
import { useCallback, useState } from "react";
import type { DuplicateThreshold } from "@/shared/types";
import { DialogActions } from "@/shared/ui/Dialog";
import type { DialogScopeInfo } from "@/shared/ui/DialogScope";
import type { JobSettingsByType } from "@/features/automation/preferences/automationPreferences";
import { RadioTileGroup, type RadioTileOption } from "@/shared/ui/RadioTileGroup";

const THRESHOLD_OPTIONS: ReadonlyArray<RadioTileOption<DuplicateThreshold>> = [
  { value: "exact", title: "Exact", description: "Only files that look identical." },
  { value: "near", title: "Near", description: "Crops, re-encodes, and small edits." },
  { value: "loose", title: "Loose", description: "Anything similar. Expect false matches." },
];

interface FindDuplicatesDialogProps {
  scope: DialogScopeInfo;
  initialSettings: JobSettingsByType["find_duplicates"];
  busy?: boolean;
  /** Replaces the start label, as when the dialog edits a workflow step instead. */
  confirmLabel?: string;
  onConfirm: (threshold: DuplicateThreshold) => void;
  onCancel: () => void;
}

export function FindDuplicatesDialog({
  scope,
  initialSettings,
  busy = false,
  confirmLabel,
  onConfirm,
  onCancel,
}: FindDuplicatesDialogProps) {
  const [threshold, setThreshold] = useState<DuplicateThreshold>(initialSettings.threshold);

  const handleConfirm = useCallback(() => {
    if (busy) return;
    onConfirm(threshold);
  }, [busy, onConfirm, threshold]);

  return (
    <GuardedDialog
      unsavedChanges={threshold !== initialSettings.threshold}
      scope={scope}
      icon={jobTypeIconFor("find_duplicates")}
      title={jobTypeLabelFor("find_duplicates")}
      description={
        <>Compares them and groups the matches. Duplicates will be marked in the gallery.</>
      }
      panelClassName="find-duplicates-dialog"
      busy={busy}
      onConfirm={handleConfirm}
      onClose={onCancel}
      footer={
        <DialogActions
          confirmLabel={confirmLabel ?? "Find duplicates"}
          busyLabel="Starting..."
          onCancel={onCancel}
        />
      }
    >
      <RadioTileGroup
        value={threshold}
        options={THRESHOLD_OPTIONS}
        label="How alike"
        disabled={busy}
        onChange={setThreshold}
      />
    </GuardedDialog>
  );
}
