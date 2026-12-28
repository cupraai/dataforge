import { defineOperation, type OperationFormProps } from "@/features/operations/defineOperation";
import { JobNotice } from "@/features/operations/sheet/JobSheetPrimitives";
import { CAPTION_RULES_FILENAME } from "@/shared/constants";
import { iconFileText } from "@/shared/icons";
import { Button } from "@/shared/ui/Button";

export function CheckCaptionRulesForm({ context }: OperationFormProps<"check_caption_rules">) {
  if (context.editingStep) {
    return (
      <p className="job-form__empty-note">
        Uses each run folder&apos;s {CAPTION_RULES_FILENAME} file. This job has no options.
      </p>
    );
  }
  if (!context.rulesReady) {
    return (
      <JobNotice
        icon={iconFileText}
        tone="attn"
        title={`No ${CAPTION_RULES_FILENAME} applies to this folder yet`}
        actions={
          context.onOpenInstructions ? (
            <Button size="xs" onClick={() => context.onOpenInstructions?.("caption_rules")}>
              Edit rules
            </Button>
          ) : undefined
        }
      >
        Add caption rules in Instructions before running Lint captions.
      </JobNotice>
    );
  }
  return (
    <div className="field">
      <div className="field__label-row">
        <span className="field__label">Rules in this folder</span>
        {context.onOpenInstructions && (
          <Button
            size="xs"
            variant="text"
            onClick={() => context.onOpenInstructions?.("caption_rules")}
          >
            Edit rules
          </Button>
        )}
      </div>
      {context.rulesText ? (
        <pre className="job-code">{context.rulesText}</pre>
      ) : (
        <JobNotice
          icon={iconFileText}
          title={`Uses ${context.rulesPath ?? CAPTION_RULES_FILENAME}`}
        />
      )}
    </div>
  );
}

export const checkCaptionRulesOperation = defineOperation({
  id: "check_caption_rules",
  description: "Checks every caption against this folder's caption rules. No model needed.",
  Form: CheckCaptionRulesForm,

  toDraft: () => ({}),
  fromRun: () => ({}),
  problem: () => null,
  toSettings: () => ({}),
  toStep: () => ({}),
});
