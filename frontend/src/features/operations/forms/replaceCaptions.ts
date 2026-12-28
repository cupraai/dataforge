import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import { defineOperation } from "@/features/operations/defineOperation";
import {
  ReplaceCaptionsForm,
  ReplaceCaptionsSample,
} from "@/features/operations/forms/ReplaceCaptionsForm";
import { joinSummaryParts, quotedSummaryText } from "@/features/operations/forms/captionHelpers";
import { iconReplace } from "@/shared/icons";
import type { ReplaceCaptionsRunSettings } from "@/shared/types";

const DEFAULT_REPLACE_CAPTIONS = emptyAutomationSettings("").replace_captions;

export const replaceCaptionsOperation = defineOperation({
  id: "replace_captions",
  icon: iconReplace,
  group: "captions",
  description: "Swaps text in every caption, or adds text to the start or end.",
  Form: ReplaceCaptionsForm,
  Sample: ReplaceCaptionsSample,
  usesServerPlan: true,

  toDraft(saved): ReplaceCaptionsRunSettings {
    return { ...DEFAULT_REPLACE_CAPTIONS, ...saved, backup: true };
  },

  fromRun(settings): ReplaceCaptionsRunSettings {
    return { ...DEFAULT_REPLACE_CAPTIONS, backup: true, ...settings };
  },

  problem(draft): string | null {
    if (draft.mode === "replace") {
      if (!draft.search) return "Enter something to search for.";
    } else if (!draft.replacement.trim()) {
      return "Enter the text to add.";
    }
    return null;
  },

  toSettings(draft): ReplaceCaptionsRunSettings {
    return {
      mode: draft.mode,
      search: draft.search,
      replacement: draft.replacement,
      use_regex: draft.use_regex,
      case_sensitive: draft.case_sensitive,
      backup: draft.backup ?? true,
    };
  },

  toStep(draft): ReplaceCaptionsRunSettings {
    return {
      mode: draft.mode,
      search: draft.search,
      replacement: draft.replacement,
      use_regex: draft.use_regex,
      case_sensitive: draft.case_sensitive,
      backup: draft.backup ?? true,
    };
  },

  summary(settings): string {
    const edit =
      settings.mode === "prepend"
        ? `Prepend ${quotedSummaryText(settings.replacement)}`
        : settings.mode === "append"
          ? `Append ${quotedSummaryText(settings.replacement)}`
          : `${quotedSummaryText(settings.search)} → ${quotedSummaryText(settings.replacement)}`;
    return joinSummaryParts([
      edit,
      settings.use_regex && "regex",
      settings.case_sensitive && "match case",
    ]);
  },
});
