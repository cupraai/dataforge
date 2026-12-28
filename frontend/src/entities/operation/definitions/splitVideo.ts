import { CLIPS_DIR_NAME } from "@/shared/constants";
import { iconScissors } from "@/shared/icons";
import { defineOperationMeta, formatSummarySeconds, frameRateSummary, joinSummary } from "./types";

export const splitVideoDefinition = defineOperationMeta({
  id: "split_video",
  group: "media",
  icon: iconScissors,
  startUi: "dialog",
  menuDescription: `Cut videos into short clips in a ${CLIPS_DIR_NAME} folder, at scene changes or evenly.`,
  undoKind: "none",
  doneWords: ["file", "split"],
  timingSplit: {
    slow: ["success", "skipped", "ffmpeg_error", "write_error"],
    fast: ["busy", "read_error"],
  },
  defaultRemembered: {
    mode: "scenes",
    sensitivity: "medium",
    interval_seconds: 5,
    longest_seconds: 5,
    shortest_seconds: 1,
    frame_rate: null,
  },
  stepSummary(settings) {
    return joinSummary([
      settings.mode === "scenes"
        ? `At scene changes (${settings.sensitivity}), up to ${formatSummarySeconds(settings.longest_seconds)}`
        : `Every ${formatSummarySeconds(settings.interval_seconds)}`,
      settings.shortest_seconds > 0 &&
        `at least ${formatSummarySeconds(settings.shortest_seconds)}`,
      frameRateSummary(settings.frame_rate),
    ]);
  },
});
