import { iconCopyCheck } from "@/shared/icons";
import { defineOperationMeta, jobStat, pluralCount } from "./types";

export const findDuplicatesDefinition = defineOperationMeta({
  id: "find_duplicates",
  group: "check",
  icon: iconCopyCheck,
  startUi: "dialog",
  menuDescription: "Find duplicate and near-duplicate media and group them for review.",
  undoKind: "none",
  doneWords: ["file", "compared"],
  steadyRate: true,
  headline(job, completed) {
    const duplicates = jobStat(job, "duplicate");
    if (duplicates === 0) return completed ? "No duplicates found" : null;
    return `${pluralCount(duplicates, "duplicate")} in ${pluralCount(jobStat(job, "group"), "group")}`;
  },
  defaultRemembered: { threshold: "near" },
  stepSummary(settings) {
    return `${settings.threshold[0].toUpperCase()}${settings.threshold.slice(1)} matches`;
  },
});
