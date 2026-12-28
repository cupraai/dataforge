import { defineOperation } from "@/features/operations/defineOperation";
import { AutoAdjustForm, AutoAdjustSample } from "@/features/operations/forms/AutoAdjustForm";
import { iconWandSparkles } from "@/shared/icons";
import type { AutoAdjustRunSettings } from "@/shared/types";

export const autoAdjustOperation = defineOperation({
  id: "auto_adjust",
  icon: iconWandSparkles,
  group: "media",
  description:
    "Applies the Auto wand to each picture and video: exposure, contrast, color intensity and casts.",
  Form: AutoAdjustForm,
  Sample: AutoAdjustSample,
  usesServerPlan: true,

  toDraft(): AutoAdjustRunSettings {
    return { replace_adjustments: false, reset_adjustments: false };
  },

  fromRun(settings): AutoAdjustRunSettings {
    return {
      replace_adjustments: false,
      reset_adjustments: false,
      ...settings,
    };
  },

  problem: () => null,

  toSettings(draft): AutoAdjustRunSettings {
    return {
      replace_adjustments: !draft.reset_adjustments && draft.replace_adjustments,
      reset_adjustments: draft.reset_adjustments,
    };
  },

  toStep(draft): AutoAdjustRunSettings {
    return {
      replace_adjustments: !draft.reset_adjustments && draft.replace_adjustments,
      reset_adjustments: draft.reset_adjustments,
    };
  },

  summary(settings): string {
    if (settings.reset_adjustments) return "Resets color adjustments";
    return settings.replace_adjustments
      ? "Replaces earlier adjustments"
      : "Keeps earlier adjustments";
  },
});
