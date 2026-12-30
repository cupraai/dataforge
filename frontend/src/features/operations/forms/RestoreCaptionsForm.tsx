import { defineOperation, type OperationFormProps } from "@/features/operations/defineOperation";
import { formatBackupStamp } from "@/features/operations/forms/captionHelpers";
import { JobNotice } from "@/features/operations/sheet/JobSheetPrimitives";
import { CAPTION_BACKUP_DIR_NAME } from "@/shared/constants";
import { iconFileDiff } from "@/shared/icons";
import { formatCount } from "@/shared/lib/format";
import { Button } from "@/shared/ui/Button";

export function RestoreCaptionsForm({ context, disabled }: OperationFormProps<"restore_captions">) {
  if (context.editingStep) {
    return (
      <p className="job-form__empty-note">
        Restores captions from each run folder&apos;s {CAPTION_BACKUP_DIR_NAME}/ directory. This job
        has no options.
      </p>
    );
  }
  const stamp = formatBackupStamp(context.backupSummary?.updated_at);
  if (!context.hasCaptionBackup) {
    return (
      <JobNotice tone="attn" title="No backup yet">
        Run Backup captions to make one.
      </JobNotice>
    );
  }

  const diffCount = context.restoreDiffCount;
  const diffTitle =
    diffCount === undefined
      ? "Checking differences..."
      : diffCount === 0
        ? "All backed-up captions match"
        : `${formatCount(diffCount)} ${diffCount === 1 ? "caption differs" : "captions differ"} from the backup`;
  const diffBody =
    diffCount === 0
      ? `Nothing in this scope differs from ${CAPTION_BACKUP_DIR_NAME}/.`
      : "Compare changes side by side, or pick specific captions to restore.";

  return (
    <>
      <JobNotice title={stamp ? `Backup of ${stamp}` : "Backup ready"}>
        {context.backupSummary
          ? `${formatCount(context.backupSummary.total)} ${context.backupSummary.total === 1 ? "caption" : "captions"}. `
          : ""}
        Files whose media is gone are skipped. The backup is kept.
      </JobNotice>

      <JobNotice
        icon={iconFileDiff}
        title={diffTitle}
        actions={
          context.onCompareCaptionBackup && (
            <Button
              size="sm"
              icon={iconFileDiff}
              disabled={disabled || !diffCount}
              onClick={context.onCompareCaptionBackup}
            >
              Compare diffs...
            </Button>
          )
        }
      >
        {diffBody}
      </JobNotice>
    </>
  );
}

export const restoreCaptionsOperation = defineOperation({
  id: "restore_captions",
  description: `Brings captions back from ${CAPTION_BACKUP_DIR_NAME}/. Compare changes or restore them all at once.`,
  Form: RestoreCaptionsForm,

  toDraft: () => ({}),
  fromRun: () => ({}),
  problem: () => null,
  toSettings: () => ({}),
  toStep: () => ({}),
});
