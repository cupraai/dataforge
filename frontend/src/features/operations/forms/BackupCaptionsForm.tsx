import { defineOperation, type OperationFormProps } from "@/features/operations/defineOperation";
import { formatBackupStamp } from "@/features/operations/forms/captionHelpers";
import { JobNotice } from "@/features/operations/sheet/JobSheetPrimitives";
import { CAPTION_BACKUP_DIR_NAME } from "@/shared/constants";
import { formatCount } from "@/shared/lib/format";
import type { BackupCaptionsRunSettings } from "@/shared/types";
import { Checkbox } from "@/shared/ui/Checkbox";

export function BackupCaptionsForm({
  value,
  onChange,
  disabled,
  context,
}: OperationFormProps<"backup_captions">) {
  const stamp = formatBackupStamp(context.backupSummary?.updated_at);
  const overwrite = Boolean(value.overwrite);
  return (
    <>
      {!context.editingStep &&
        (context.hasCaptionBackup ? (
          <JobNotice title={stamp ? `Last backup: ${stamp}` : "Existing backup in .backup/"}>
            {context.backupSummary
              ? `${formatCount(context.backupSummary.total)} ${context.backupSummary.total === 1 ? "caption" : "captions"}. `
              : ""}
            {overwrite
              ? "Existing backup copies will be replaced."
              : "Existing backup copies will be kept."}
          </JobNotice>
        ) : (
          <JobNotice title="No backup yet">
            Copies caption files into {CAPTION_BACKUP_DIR_NAME}/.
          </JobNotice>
        ))}
      <Checkbox
        label="Overwrite existing backups"
        hint="Asked every time, never remembered."
        checked={overwrite}
        disabled={disabled}
        onChange={(next) => onChange({ overwrite: next })}
      />
    </>
  );
}

export const backupCaptionsOperation = defineOperation({
  id: "backup_captions",
  description: `Copies captions into ${CAPTION_BACKUP_DIR_NAME}/. Existing backups are kept unless overwritten.`,
  Form: BackupCaptionsForm,

  toDraft: (): BackupCaptionsRunSettings => ({ overwrite: false }),
  fromRun: (settings): BackupCaptionsRunSettings => ({
    overwrite: Boolean(settings.overwrite),
  }),
  problem: () => null,
  toSettings: (draft): BackupCaptionsRunSettings => ({
    overwrite: Boolean(draft.overwrite),
  }),
  toStep: (draft): BackupCaptionsRunSettings => ({
    overwrite: Boolean(draft.overwrite),
  }),
});
