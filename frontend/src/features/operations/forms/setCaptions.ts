import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import { defineOperation } from "@/features/operations/defineOperation";
import { SetCaptionsForm } from "@/features/operations/forms/SetCaptionsForm";
import { joinSummaryParts, quotedSummaryText } from "@/features/operations/forms/captionHelpers";
import { iconMessageSquareText } from "@/shared/icons";
import type { SetCaptionsRunSettings } from "@/shared/types";

const DEFAULT_SET_CAPTIONS = emptyAutomationSettings("").set_captions;

export const setCaptionsOperation = defineOperation({
  id: "set_captions",
  icon: iconMessageSquareText,
  group: "captions",
  description: "Gives every file the same caption.",
  Form: SetCaptionsForm,
  usesServerPlan: true,

  toDraft(saved): SetCaptionsRunSettings {
    return { ...DEFAULT_SET_CAPTIONS, ...saved, overwrite: false };
  },

  fromRun(settings): SetCaptionsRunSettings {
    return { ...DEFAULT_SET_CAPTIONS, overwrite: false, ...settings };
  },

  problem(draft): string | null {
    return !draft.caption.trim() && !draft.overwrite ? "Enter the caption text." : null;
  },

  toSettings(draft): SetCaptionsRunSettings {
    return {
      caption: draft.caption,
      overwrite: Boolean(draft.overwrite),
      caption_format: draft.caption_format,
    };
  },

  toStep(draft): SetCaptionsRunSettings {
    return {
      caption: draft.caption,
      overwrite: Boolean(draft.overwrite),
      caption_format: draft.caption_format,
    };
  },

  summary(settings): string {
    return joinSummaryParts([
      settings.caption ? quotedSummaryText(settings.caption) : "Empty caption",
      settings.caption_format === "ideogram" && "Ideogram 4",
      settings.overwrite ? "replaces existing captions" : "only where missing",
    ]);
  },
});
