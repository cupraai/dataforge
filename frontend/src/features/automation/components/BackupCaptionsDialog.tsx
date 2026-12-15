import { GuardedDialog } from "@/shared/ui/GuardedDialog";
import { jobTypeIconFor, jobTypeLabelFor } from "@/features/jobs/lib/jobMeta";
import { useCallback } from "react";
import { DialogActions } from "@/shared/ui/Dialog";
import type { DialogScopeInfo } from "@/shared/ui/DialogScope";
import type { JobSettingsByType } from "@/features/automation/preferences/automationPreferences";
import { CAPTION_BACKUP_DIR_NAME } from "@/shared/constants";

interface BackupCaptionsDialogProps {
  scope: DialogScopeInfo;
  initialSettings: JobSettingsByType["backup_captions"];
  busy?: boolean;
  /** Replaces the start label, as when the dialog edits a workflow step instead. */
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export function BackupCaptionsDialog({
  scope,
  busy = false,
  confirmLabel,
  onConfirm,
  onCancel,
}: BackupCaptionsDialogProps) {
  const handleConfirm = useCallback(() => {
    if (busy) return;
    onConfirm();
  }, [busy, onConfirm]);

  return (
    <GuardedDialog
      role="alertdialog"
      scope={scope}
      icon={jobTypeIconFor("backup_captions")}
      title={jobTypeLabelFor("backup_captions")}
      description={
        <>
          Copies the current captions into <strong>{CAPTION_BACKUP_DIR_NAME}</strong>. Existing
          backups are overwritten.
        </>
      }
      panelClassName="backup-captions-dialog"
      busy={busy}
      onConfirm={handleConfirm}
      onClose={onCancel}
      footer={
        <DialogActions
          confirmLabel={confirmLabel ?? "Back up captions"}
          busyLabel="Starting..."
          onCancel={onCancel}
        />
      }
    />
  );
}
