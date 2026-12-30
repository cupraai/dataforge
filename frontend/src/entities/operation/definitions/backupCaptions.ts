import { iconArchive } from "@/shared/icons";
import { defineOperationMeta } from "./types";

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
  stepSummary(settings) {
    return settings.overwrite ? "Replaces existing backups" : "Keeps existing backups";
  },
});
