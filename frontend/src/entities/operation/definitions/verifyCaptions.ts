import { iconMessageSquareWarning } from "@/shared/icons";
import {
  DEFAULT_PRESERVE_THINKING,
  DEFAULT_THINKING,
  defineOperationMeta,
  jobStat,
  joinSummary,
  pluralCount,
  quoted,
  syspromptPlacementSummary,
  thinkingSummary,
} from "./types";

export const verifyCaptionsDefinition = defineOperationMeta({
  id: "verify_captions",
  group: "check",
  icon: iconMessageSquareWarning,
  startUi: "dialog",
  menuDescription: "Have the local model compare each caption with its media.",
  needs: "vision",
  undoKind: "none",
  doneWords: ["caption", "checked"],
  headline(job, completed) {
    const issues = jobStat(job, "issues_found");
    if (issues === 0) return completed ? "No caption issues found" : null;
    return `${pluralCount(issues, "caption")} flagged`;
  },
  timingSplit: {
    slow: ["success", "api_error", "parse_error", "frame_error", "read_error", "write_error"],
    fast: ["no_caption"],
  },
  defaultRemembered: {
    thinking: DEFAULT_THINKING,
    preserve_thinking: DEFAULT_PRESERVE_THINKING,
    instruction: "",
    sysprompt_placement: "off",
  },
  stepSummary(settings, thinkingChoices) {
    return joinSummary([
      thinkingSummary(settings.thinking, thinkingChoices),
      settings.instruction && quoted(settings.instruction),
      syspromptPlacementSummary(settings.sysprompt_placement),
    ]);
  },
});
