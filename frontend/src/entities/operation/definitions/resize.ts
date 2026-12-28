import { iconScaling } from "@/shared/icons";
import {
  defineOperationMeta,
  frameRateSummary,
  joinSummary,
  MEDIA_KIND_SPLIT,
  RESIZE_MODE_LABELS,
} from "./types";

export const resizeDefinition = defineOperationMeta({
  id: "resize",
  group: "media",
  icon: iconScaling,
  startUi: "dialog",
  menuDescription: "Scale media to a megapixel size with sides on a pixel grid, for training.",
  undoKind: "originals",
  doneWords: ["file", "resized"],
  timingSplit: {
    ...MEDIA_KIND_SPLIT,
    fast: [...MEDIA_KIND_SPLIT.fast, "unchanged", "skipped"],
  },
  defaultRemembered: { megapixels: 2, multiple: 32, mode: "larger" },
  stepSummary(settings) {
    if (settings.reset_size) return "Resets the size";
    return joinSummary([
      `${settings.megapixels} MP`,
      `multiple of ${settings.multiple}`,
      RESIZE_MODE_LABELS[settings.mode],
      frameRateSummary(settings.frame_rate),
    ]);
  },
});
