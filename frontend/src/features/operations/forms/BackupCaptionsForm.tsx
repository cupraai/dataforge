import { defineOperation, type OperationFormProps } from "@/features/operations/defineOperation";
import { formatBackupStamp } from "@/features/operations/forms/captionHelpers";
import { JobNotice } from "@/features/operations/sheet/JobSheetPrimitives";
import { CAPTION_BACKUP_DIR_NAME } from "@/shared/constants";
import { formatCount } from "@/shared/lib/format";

export function BackupCaptionsForm({ context }: OperationFormProps<"backup_captions">) {
  const stamp = formatBackupStamp(context.backupPreview?.updated_at);
  return (
    <>
      {!context.editingStep &&
        (context.hasCaptionBackup ? (
          <JobNotice title={stamp ? `Last backup: ${stamp}` : "Existing backup in .backup/"}>
            {context.backupPreview
              ? `${formatCount(context.backupPreview.total)} ${context.backupPreview.total === 1 ? "caption" : "captions"}.`
              : "Older backup copies will be replaced."}
          </JobNotice>
        ) : (
          <JobNotice title="No backup yet">
            Copies every caption file into {CAPTION_BACKUP_DIR_NAME}/.
          </JobNotice>
        ))}
      <p className="job-form__empty-note">This job has no options.</p>
    </>
  );
}

export const backupCaptionsOperation = defineOperation({
  id: "backup_captions",
  description: `Copies every caption file into ${CAPTION_BACKUP_DIR_NAME}/, replacing older copies.`,
  Form: BackupCaptionsForm,

  toDraft: () => ({}),
  fromRun: () => ({}),
  problem: () => null,
  toSettings: () => ({}),
  toStep: () => ({}),
});
