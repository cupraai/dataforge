import { iconArchive } from "@/shared/icons";
import { defineOperationMeta, NO_STEP_SETTINGS } from "./types";

export const backupCaptionsDefinition = defineOperationMeta({
  id: "backup_captions",
  group: "files",
  icon: iconArchive,
  startUi: "dialog",
  menuDescription: "Copy captions into the .backup folder.",
  undoKind: "none",
  doneWords: ["caption", "copied"],
  steadyRate: true,
  defaultRemembered: {},
  stepSummary() {
    return NO_STEP_SETTINGS;
  },
});
