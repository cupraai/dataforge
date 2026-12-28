import { iconTimer } from "@/shared/icons";
import { defineOperationMeta, formatSummarySeconds } from "./types";

export const DEFAULT_TRIM_LENGTH_SECONDS = 5;

export const trimVideoDefinition = defineOperationMeta({
  id: "trim_video",
  group: "media",
  icon: iconTimer,
  startUi: "dialog",
  menuDescription: "Shorten videos to a longest length, keeping the start, middle or end.",
  undoKind: "originals",
  doneWords: ["file", "shortened"],
  timingSplit: {
    slow: ["success", "ffmpeg_error", "write_error"],
    fast: ["unchanged", "busy", "read_error"],
  },
  defaultRemembered: { max_seconds: DEFAULT_TRIM_LENGTH_SECONDS, keep: "start" },
  stepSummary(settings) {
    if (settings.reset_trim) return "Clears the trim";
    return `Up to ${formatSummarySeconds(settings.max_seconds)}, keeps the ${settings.keep}`;
  },
});
