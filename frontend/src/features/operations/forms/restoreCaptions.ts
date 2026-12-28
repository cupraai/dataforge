import { defineOperation } from "@/features/operations/defineOperation";
import {
  RestoreCaptionsForm,
  RestoreCaptionsSample,
} from "@/features/operations/forms/RestoreCaptionsForm";
import { NO_OPERATION_SETTINGS } from "@/features/operations/forms/captionHelpers";
import { CAPTION_BACKUP_DIR_NAME } from "@/shared/constants";
import { iconArchiveRestore } from "@/shared/icons";

export const restoreCaptionsOperation = defineOperation({
  id: "restore_captions",
  icon: iconArchiveRestore,
  group: "files",
  description: `Brings captions back from ${CAPTION_BACKUP_DIR_NAME}/. Restore all of them, or single ones on the right.`,
  Form: RestoreCaptionsForm,
  Sample: RestoreCaptionsSample,
  usesServerPlan: true,

  toDraft: () => ({}),
  fromRun: () => ({}),
  problem: () => null,
  toSettings: () => ({}),
  toStep: () => ({}),
  summary: () => NO_OPERATION_SETTINGS,
});
