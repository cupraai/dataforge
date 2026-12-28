import { iconArchiveRestore } from "@/shared/icons";
import { defineOperationMeta, NO_STEP_SETTINGS } from "./types";

export const restoreCaptionsDefinition = defineOperationMeta({
  id: "restore_captions",
  group: "files",
  icon: iconArchiveRestore,
  startUi: "dialog",
  menuDescription: "Bring captions back from the .backup folder.",
  requires: { flag: "hasCaptionBackup", reason: "No caption backup in this folder." },
  undoKind: "undo",
  doneWords: ["caption", "restored"],
  steadyRate: true,
  stepSummary() {
    return NO_STEP_SETTINGS;
  },
});
