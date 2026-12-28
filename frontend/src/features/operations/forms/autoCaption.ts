import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import { UNKNOWN_THINKING_CHOICES, supportedThinking } from "@/entities/service/thinking";
import { defineOperation } from "@/features/operations/defineOperation";
import { AutoCaptionForm, AutoCaptionSample } from "@/features/operations/forms/AutoCaptionForm";
import { joinSummaryParts, thinkingSummary } from "@/features/operations/forms/captionHelpers";
import { iconMessageSquareSparkle } from "@/shared/icons";
import type { AutoCaptionJobSettings } from "@/shared/types";

const DEFAULT_AUTO_CAPTION = emptyAutomationSettings("").auto_caption;

export const autoCaptionOperation = defineOperation({
  id: "auto_caption",
  icon: iconMessageSquareSparkle,
  group: "captions",
  description:
    "Writes missing captions and expands short drafts, using the picture and this folder's system prompt.",
  Form: AutoCaptionForm,
  Sample: AutoCaptionSample,
  usesServerPlan: true,

  toDraft(saved): AutoCaptionJobSettings {
    return { ...DEFAULT_AUTO_CAPTION, ...saved };
  },

  fromRun(settings): AutoCaptionJobSettings {
    return { ...DEFAULT_AUTO_CAPTION, ...settings };
  },

  problem(): string | null {
    return null;
  },

  toSettings(draft, context): AutoCaptionJobSettings {
    return {
      ...draft,
      thinking: supportedThinking(
        draft.thinking,
        context.thinkingChoices ?? UNKNOWN_THINKING_CHOICES,
      ),
    };
  },

  toStep(draft): AutoCaptionJobSettings {
    return { ...draft };
  },

  summary(settings, context): string {
    return joinSummaryParts([
      settings.caption_format === "ideogram" && "Ideogram 4",
      thinkingSummary(settings.thinking, context.thinkingChoices),
      // An Ideogram 4 run never sends audio.
      settings.caption_audio && settings.caption_format === "text" && "with audio",
    ]);
  },
});
