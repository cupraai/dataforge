import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import { defineOperation } from "@/features/operations/defineOperation";
import { FindDuplicatesForm } from "@/features/operations/forms/FindDuplicatesForm";
import { iconCopyCheck } from "@/shared/icons";
import type { FindDuplicatesJobSettings } from "@/shared/types";

const DEFAULT_FIND_DUPLICATES = emptyAutomationSettings("").find_duplicates;

export const findDuplicatesOperation = defineOperation({
  id: "find_duplicates",
  icon: iconCopyCheck,
  group: "check",
  description: "Groups pictures that look alike. Nothing is deleted until you decide in Review.",
  Form: FindDuplicatesForm,
  usesServerPlan: true,

  toDraft(saved): FindDuplicatesJobSettings {
    return { ...DEFAULT_FIND_DUPLICATES, ...saved };
  },

  fromRun(settings): FindDuplicatesJobSettings {
    return { ...DEFAULT_FIND_DUPLICATES, ...settings };
  },

  problem: () => null,

  toSettings(draft): FindDuplicatesJobSettings {
    return { threshold: draft.threshold };
  },

  toStep(draft): FindDuplicatesJobSettings {
    return { threshold: draft.threshold };
  },

  summary(settings): string {
    return `${settings.threshold[0].toUpperCase()}${settings.threshold.slice(1)} matches`;
  },
});
