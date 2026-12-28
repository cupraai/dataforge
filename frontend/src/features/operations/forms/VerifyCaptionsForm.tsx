import { appendSnippet } from "@/features/operations/appendSnippet";
import type { OperationFormProps } from "@/features/operations/defineOperation";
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
