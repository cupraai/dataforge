import { defineOperation } from "@/features/operations/defineOperation";
import { CheckCaptionRulesForm } from "@/features/operations/forms/CheckCaptionRulesForm";
import { iconMessageSquareSquiggle } from "@/shared/icons";

export const checkCaptionRulesOperation = defineOperation({
  id: "check_caption_rules",
  icon: iconMessageSquareSquiggle,
  group: "check",
  description: "Checks every caption against this folder's caption rules. No model needed.",
  Form: CheckCaptionRulesForm,
  usesServerPlan: true,

  toDraft: () => ({}),
  fromRun: () => ({}),
  problem: () => null,
  toSettings: () => ({}),
  toStep: () => ({}),
  summary: () => "This folder's rules",
});
