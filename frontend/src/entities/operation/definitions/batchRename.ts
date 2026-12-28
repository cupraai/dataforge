import { iconTextCursorInput } from "@/shared/icons";
import { defineOperationMeta } from "./types";

export const batchRenameDefinition = defineOperationMeta({
  id: "batch_rename",
  group: "files",
  icon: iconTextCursorInput,
  startUi: "dialog",
  menuDescription: "Rename media files.",
  undoKind: "irreversible",
  doneWords: ["file", "renamed"],
  steadyRate: true,
  defaultRemembered: { stem: "", start_number: 1 },
  stepSummary(settings) {
    return `${settings.stem || "Unnamed"}, numbered from ${settings.start_number}`;
  },
});
