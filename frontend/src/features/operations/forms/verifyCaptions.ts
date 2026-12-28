import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import { UNKNOWN_THINKING_CHOICES, supportedThinking } from "@/entities/service/thinking";
import { defineOperation } from "@/features/operations/defineOperation";
import { VerifyCaptionsForm } from "@/features/operations/forms/VerifyCaptionsForm";
import {
  joinSummaryParts,
  quotedSummaryText,
  syspromptPlacementSummary,
  thinkingSummary,
} from "@/features/operations/forms/captionHelpers";
import { iconMessageSquareWarning } from "@/shared/icons";
import type { VerifyCaptionsJobSettings } from "@/shared/types";

const DEFAULT_VERIFY_CAPTIONS = emptyAutomationSettings("").verify_captions;

export const verifyCaptionsOperation = defineOperation({
  id: "verify_captions",
  icon: iconMessageSquareWarning,
  group: "check",
  description:
    "A model compares each caption with its picture and reports what does not match. Captions stay as they are.",
  Form: VerifyCaptionsForm,
  usesServerPlan: true,

  toDraft(saved): VerifyCaptionsJobSettings {
    return { ...DEFAULT_VERIFY_CAPTIONS, ...saved };
  },

  fromRun(settings): VerifyCaptionsJobSettings {
    return { ...DEFAULT_VERIFY_CAPTIONS, ...settings };
  },

  problem(): string | null {
    return null;
  },

  toSettings(draft, context): VerifyCaptionsJobSettings {
    return {
      ...draft,
      thinking: supportedThinking(
        draft.thinking,
        context.thinkingChoices ?? UNKNOWN_THINKING_CHOICES,
      ),
    };
  },

  toStep(draft): VerifyCaptionsJobSettings {
    return { ...draft };
  },

  summary(settings, context): string {
    return joinSummaryParts([
      thinkingSummary(settings.thinking, context.thinkingChoices),
      settings.instruction && quotedSummaryText(settings.instruction),
      syspromptPlacementSummary(settings.sysprompt_placement),
    ]);
  },
});
