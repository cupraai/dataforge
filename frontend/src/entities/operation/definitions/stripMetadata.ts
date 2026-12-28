import { iconEraser } from "@/shared/icons";
import { defineOperationMeta, MEDIA_KIND_SPLIT, NO_STEP_SETTINGS } from "./types";

export const stripMetadataDefinition = defineOperationMeta({
  id: "strip_metadata",
  group: "files",
  icon: iconEraser,
  startUi: "confirm",
  menuDescription: "Remove embedded metadata from media files.",
  confirm: {
    title: "Start strip metadata?",
    description: () =>
      "Removes embedded metadata from every JPG, PNG, WebP, BMP, MP4, MOV, and M4V file in scope.",
    confirmLabel: "Start strip metadata",
  },
  undoKind: "irreversible",
  doneWords: ["file", "stripped"],
  timingSplit: MEDIA_KIND_SPLIT,
  stepSummary() {
    return NO_STEP_SETTINGS;
  },
});
