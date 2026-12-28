import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import { defineOperation } from "@/features/operations/defineOperation";
import {
  ComfyShowcaseForm,
  ComfyShowcaseSample,
} from "@/features/operations/forms/ComfyShowcaseForm";
import { createBlankShowcaseItem } from "@/features/operations/forms/comfyShowcaseHelpers";
import { validateFilePrefix } from "@/features/operations/forms/editingHelpers";
import { showcaseBody } from "@/features/operations/showcase";
import { iconImages } from "@/shared/icons";
import type { ComfyShowcaseJobSettings } from "@/shared/types";

const DEFAULT_COMFY_SHOWCASE = emptyAutomationSettings("").comfy_showcase;

function cloneShowcaseSettings(source: ComfyShowcaseJobSettings): ComfyShowcaseJobSettings {
  return {
    ...source,
    // The form never shows an empty list, so the first item has to be in the draft too.
    items:
      source.items.length > 0
        ? source.items.map((item) => ({
            ...item,
            loras: item.loras.map((lora) => ({ ...lora })),
            inputs: { ...item.inputs },
          }))
        : [createBlankShowcaseItem()],
    subject_loras: [...source.subject_loras],
  };
}

export const comfyShowcaseOperation = defineOperation({
  id: "comfy_showcase",
  icon: iconImages,
  group: "integrations",
  description:
    "Renders several prompts with a LoRA you trained, or compares its saves on one sheet.",
  Form: ComfyShowcaseForm,
  Sample: ComfyShowcaseSample,
  usesServerPlan: true,

  toDraft(saved): ComfyShowcaseJobSettings {
    return cloneShowcaseSettings({ ...DEFAULT_COMFY_SHOWCASE, ...saved });
  },

  fromRun(settings): ComfyShowcaseJobSettings {
    return cloneShowcaseSettings({ ...DEFAULT_COMFY_SHOWCASE, ...settings });
  },

  problem(draft, context): string | null {
    if (context.comfyPresetMissing) return "Choose an available preset.";
    if (!draft.preset) return "Choose a preset.";
    if (draft.subject_loras.length === 0) return "Choose at least one LoRA.";
    const enabledCount = draft.items.filter((item) => item.enabled).length;
    if (enabledCount === 0) return "Turn on at least one item.";
    const total = enabledCount * draft.subject_loras.length;
    if (total > 200) return "At most 200 generations per showcase run.";
    if (draft.make_sheet && total > 64) return "A showcase sheet can hold at most 64 cells.";
    return validateFilePrefix(draft.name_prefix);
  },

  toSettings(draft, context): ComfyShowcaseJobSettings {
    return showcaseBody(draft, context.showcasePreset ?? null);
  },

  summary: () => "",
});
