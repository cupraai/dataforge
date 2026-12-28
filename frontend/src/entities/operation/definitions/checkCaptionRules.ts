import { CAPTION_RULES_FILENAME } from "@/shared/constants";
import { iconMessageSquareSquiggle } from "@/shared/icons";
import { defineOperationMeta, jobStat, pluralCount } from "./types";

export const checkCaptionRulesDefinition = defineOperationMeta({
  id: "check_caption_rules",
  group: "check",
  icon: iconMessageSquareSquiggle,
  startUi: "dialog",
  menuDescription: `Check captions against your ${CAPTION_RULES_FILENAME} file, no model needed.`,
  undoKind: "none",
  doneWords: ["caption", "checked"],
  steadyRate: true,
  headline(job, completed) {
    const issues = jobStat(job, "issues_found");
    if (issues === 0) return completed ? "No caption issues found" : null;
    return `${pluralCount(issues, "caption")} flagged`;
  },
  stepSummary() {
    return "This folder's rules";
  },
});
