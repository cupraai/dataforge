import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import { defineOperation } from "@/features/operations/defineOperation";
import { joinSummaryParts } from "@/features/operations/forms/captionHelpers";
import { formatFrameRate } from "@/features/operations/forms/editingHelpers";
import { ResizeForm, ResizeSample } from "@/features/operations/forms/ResizeForm";
import { MAX_RESIZE_MEGAPIXELS, MAX_RESIZE_MULTIPLE } from "@/shared/constants";
import { iconScaling } from "@/shared/icons";
import type { ResizeMode, ResizeRunSettings } from "@/shared/types";

const DEFAULT_RESIZE = emptyAutomationSettings("").resize;

const RESIZE_MODE_LABELS: Record<ResizeMode, string> = {
  larger: "only larger",
  smaller: "only smaller",
  both: "larger and smaller",
};

function validMegapixels(value: number): boolean {
  return Number.isFinite(value) && value > 0 && value <= MAX_RESIZE_MEGAPIXELS;
}

function validMultiple(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= MAX_RESIZE_MULTIPLE;
}

export const resizeOperation = defineOperation({
  id: "resize",
  icon: iconScaling,
  group: "media",
  description: "Fits pictures and videos to a megapixel size on a pixel grid.",
  Form: ResizeForm,
  Sample: ResizeSample,
  usesServerPlan: true,

  toDraft(saved): ResizeRunSettings {
    return {
      ...DEFAULT_RESIZE,
      ...saved,
      frame_rate: saved.frame_rate ?? null,
      reset_size: false,
    };
  },

  fromRun(settings): ResizeRunSettings {
    return {
      ...DEFAULT_RESIZE,
      frame_rate: null,
      reset_size: false,
      ...settings,
    };
  },

  problem(draft): string | null {
    if (draft.reset_size) return null;
    if (!validMegapixels(draft.megapixels)) {
      return `Megapixels must be above 0 and at most ${MAX_RESIZE_MEGAPIXELS}.`;
    }
    if (!validMultiple(draft.multiple)) {
      return `The pixel multiple must be a whole number from 1 to ${MAX_RESIZE_MULTIPLE}.`;
    }
    return null;
  },

  toSettings(draft, context): ResizeRunSettings {
    if (draft.reset_size) {
      const remembered = context.saved?.resize;
      return {
        megapixels:
          remembered?.megapixels ??
          (validMegapixels(draft.megapixels) ? draft.megapixels : DEFAULT_RESIZE.megapixels),
        multiple:
          remembered?.multiple ??
          (validMultiple(draft.multiple) ? draft.multiple : DEFAULT_RESIZE.multiple),
        mode: remembered?.mode ?? draft.mode,
        frame_rate: remembered?.frame_rate ?? draft.frame_rate ?? null,
        reset_size: true,
      };
    }
    return { ...draft, reset_size: false };
  },

  toStep(draft): ResizeRunSettings {
    return { ...draft };
  },

  summary(settings): string {
    if (settings.reset_size) return "Resets the size";
    return joinSummaryParts([
      `${settings.megapixels} MP`,
      `multiple of ${settings.multiple}`,
      RESIZE_MODE_LABELS[settings.mode],
      formatFrameRate(settings.frame_rate),
    ]);
  },
});
