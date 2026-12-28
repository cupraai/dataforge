import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import { UNKNOWN_THINKING_CHOICES, supportedThinking } from "@/entities/service/thinking";
import { defineOperation } from "@/features/operations/defineOperation";
import { EditCaptionsForm, EditCaptionsSample } from "@/features/operations/forms/EditCaptionsForm";
import {
  joinSummaryParts,
  quotedSummaryText,
  syspromptPlacementSummary,
  thinkingSummary,
} from "@/features/operations/forms/captionHelpers";
import { iconPencilSparkles } from "@/shared/icons";
import type { EditCaptionsRunSettings } from "@/shared/types";

const DEFAULT_EDIT_CAPTIONS = emptyAutomationSettings("").edit_captions;

export const editCaptionsOperation = defineOperation({
  id: "edit_captions",
  icon: iconPencilSparkles,
  group: "captions",
  description: "A model rewrites each caption to your instruction.",
  Form: EditCaptionsForm,
  Sample: EditCaptionsSample,
  usesServerPlan: true,

  toDraft(saved): EditCaptionsRunSettings {
    return { ...DEFAULT_EDIT_CAPTIONS, ...saved, backup: true };
  },

  fromRun(settings): EditCaptionsRunSettings {
    return { ...DEFAULT_EDIT_CAPTIONS, backup: true, ...settings };
  },

  problem(draft): string | null {
    return draft.instruction.trim() ? null : "Enter an instruction.";
  },

  toSettings(draft, context): EditCaptionsRunSettings {
    return {
      ...draft,
      thinking: supportedThinking(
        draft.thinking,
        context.thinkingChoices ?? UNKNOWN_THINKING_CHOICES,
      ),
      instruction: draft.instruction.trim(),
      backup: draft.backup ?? true,
    };
  },

  toStep(draft): EditCaptionsRunSettings {
    return { ...draft };
  },

  summary(settings, context): string {
    return joinSummaryParts([
      thinkingSummary(settings.thinking, context.thinkingChoices),
      settings.instruction ? quotedSummaryText(settings.instruction) : "No instruction",
      settings.vision && "sends media",
      syspromptPlacementSummary(settings.sysprompt_placement),
    ]);
  },
});
