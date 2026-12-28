import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import { UNKNOWN_THINKING_CHOICES, supportedThinking } from "@/entities/service/thinking";
import { appendSnippet } from "@/features/operations/appendSnippet";
import { defineOperation, type OperationFormProps } from "@/features/operations/defineOperation";
import type { VerifyCaptionsJobSettings } from "@/shared/types";
import { ThinkingControls } from "@/features/operations/forms/CaptionFormControls";
import { SavedSnippetMenu } from "@/features/operations/SavedSnippetMenu";
import { SyspromptPlacementMenu } from "@/features/operations/SyspromptPlacementMenu";
import { Field, TextArea } from "@/shared/ui/Field";

export function VerifyCaptionsForm({
  value,
  onChange,
  disabled,
  context,
}: OperationFormProps<"verify_captions">) {
  return (
    <>
      <Field
        label="Instruction"
        hint="Optional facts about the dataset for the checker."
        labelEnd={
          <div className="job-form__label-tools">
            <SavedSnippetMenu
              book="verify_instructions"
              text={value.instruction}
              disabled={disabled}
              onInsert={(snippet) =>
                onChange({ instruction: appendSnippet(value.instruction, snippet) })
              }
            />
            <SyspromptPlacementMenu
              value={value.sysprompt_placement}
              folderPath={context.folderPath}
              editingStep={context.editingStep}
              disabled={disabled}
              onChange={(sysprompt_placement) => onChange({ sysprompt_placement })}
            />
          </div>
        }
      >
        {(control) => (
          <TextArea
            {...control}
            rows={3}
            value={value.instruction}
            disabled={disabled}
            placeholder="e.g. typical poses or recurring subjects"
            onChange={(event) => onChange({ instruction: event.target.value })}
          />
        )}
      </Field>
      <ThinkingControls
        thinking={value.thinking}
        preserveThinking={value.preserve_thinking}
        visionInfo={context.visionInfo}
        visionReady={context.visionReady}
        disabled={disabled}
        onChangeThinking={(thinking) => onChange({ thinking })}
        onChangePreserve={(preserve_thinking) => onChange({ preserve_thinking })}
      />
    </>
  );
}

const DEFAULT_VERIFY_CAPTIONS = emptyAutomationSettings("").verify_captions;

export const verifyCaptionsOperation = defineOperation({
  id: "verify_captions",
  description:
    "A model compares each caption with its picture and reports what does not match. Captions stay as they are.",
  Form: VerifyCaptionsForm,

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
});
