import { iconWandSparkles } from "@/shared/icons";
import { defineOperationMeta, MEDIA_KIND_SPLIT } from "./types";

export const autoAdjustDefinition = defineOperationMeta({
  id: "auto_adjust",
  group: "media",
  icon: iconWandSparkles,
  startUi: "dialog",
  menuDescription: "Correct exposure, contrast and color with the Adjust wand.",
  undoKind: "originals",
  doneWords: ["file", "adjusted"],
  timingSplit: {
    ...MEDIA_KIND_SPLIT,
    fast: [...MEDIA_KIND_SPLIT.fast, "unchanged", "skipped"],
  },
  stepSummary(settings) {
    if (settings.reset_adjustments) return "Resets color adjustments";
    return settings.replace_adjustments
      ? "Replaces earlier adjustments"
      : "Keeps earlier adjustments";
  },
});
