import { defineOperation } from "@/features/operations/defineOperation";
import { BackupCaptionsForm } from "@/features/operations/forms/BackupCaptionsForm";
import { NO_OPERATION_SETTINGS } from "@/features/operations/forms/captionHelpers";
import { CAPTION_BACKUP_DIR_NAME } from "@/shared/constants";
import { iconArchive } from "@/shared/icons";

export const backupCaptionsOperation = defineOperation({
  id: "backup_captions",
  icon: iconArchive,
  group: "files",
  description: `Copies every caption file into ${CAPTION_BACKUP_DIR_NAME}/, replacing older copies.`,
  Form: BackupCaptionsForm,
  usesServerPlan: true,

  toDraft: () => ({}),
  fromRun: () => ({}),
  problem: () => null,
  toSettings: () => ({}),
  toStep: () => ({}),
  summary: () => NO_OPERATION_SETTINGS,
});
