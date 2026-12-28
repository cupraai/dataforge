import { iconOctagonAlert } from "@/shared/icons";
import {
  defineOperationMeta,
  formatSummarySeconds,
  jobStat,
  joinSummary,
  pluralCount,
} from "./types";

export const checkQualityDefinition = defineOperationMeta({
  id: "check_quality",
  group: "check",
  icon: iconOctagonAlert,
  startUi: "dialog",
  menuDescription: "Flag media that would train badly: blur, noise, compression, bars, cuts.",
  undoKind: "none",
  doneWords: ["file", "checked"],
  headline(job, completed) {
    const flagged = jobStat(job, "flagged");
    if (flagged === 0) return completed ? "No quality problems found" : null;
    const unusable = jobStat(job, "unusable");
    const files = `${pluralCount(flagged, "file")} flagged`;
    return unusable > 0 ? `${files}, ${unusable} with errors` : files;
  },
  defaultRemembered: {
    resolution: 1024,
    video_resolution: 512,
    fps: 24,
    min_seconds: 1,
    max_seconds: 10,
  },
  stepSummary(settings) {
    return joinSummary([
      `Images at ${settings.resolution} px`,
      `video at ${settings.video_resolution} px and ${settings.fps} fps`,
      `clips ${formatSummarySeconds(settings.min_seconds)} to ${formatSummarySeconds(settings.max_seconds)}`,
    ]);
  },
});
