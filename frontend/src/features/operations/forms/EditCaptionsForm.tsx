import { useState } from "react";
import { sampleOperation } from "@/entities/operation/api/operations";
import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import { UNKNOWN_THINKING_CHOICES, supportedThinking } from "@/entities/service/thinking";
import { appendSnippet } from "@/features/operations/appendSnippet";
import {
  defineOperation,
  type OperationFormProps,
  type OperationSampleProps,
} from "@/features/operations/defineOperation";
import { ThinkingControls } from "@/features/operations/forms/CaptionFormControls";
import { SavedSnippetMenu } from "@/features/operations/SavedSnippetMenu";
import { CaptionSampleDiff } from "@/features/operations/sheet/CaptionSampleDiff";
import { SyspromptPlacementMenu } from "@/features/operations/SyspromptPlacementMenu";
import { formatApiError } from "@/shared/api/http";
import { CAPTION_BACKUP_DIR_NAME } from "@/shared/constants";
import { iconSparkles } from "@/shared/icons";
import type { EditCaptionsPreviewResponse, EditCaptionsRunSettings } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { Checkbox } from "@/shared/ui/Checkbox";
import { Field, TextArea } from "@/shared/ui/Field";

export function EditCaptionsForm({
  value,
  onChange,
  disabled,
  context,
}: OperationFormProps<"edit_captions">) {
  return (
    <>
      <Field
        label="Instruction"
        labelEnd={
          <div className="job-form__label-tools">
            <SavedSnippetMenu
              book="instructions"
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
            rows={4}
            value={value.instruction}
            disabled={disabled}
            placeholder="e.g. Rewrite each caption in present tense"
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
      <Checkbox
        variant="switch"
        label="Send media"
        hint="Edits can check what the media shows."
        checked={value.vision}
        disabled={disabled}
        onChange={(vision) => onChange({ vision })}
      />
      <Checkbox
        label="Back up captions first"
        hint={`Refreshes the copies in ${CAPTION_BACKUP_DIR_NAME}/ before anything changes.`}
        checked={value.backup ?? true}
        disabled={disabled}
        onChange={(backup) => onChange({ backup })}
      />
    </>
  );
}

export function EditCaptionsSample({
  value,
  context,
  plan,
  disabled,
}: OperationSampleProps<"edit_captions">) {
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<EditCaptionsPreviewResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (plan.actionCount === 0) return null;

  const canRun =
    !disabled &&
    !running &&
    context.visionReady &&
    !context.visionUnreachable &&
    Boolean(value.instruction.trim()) &&
    Boolean(context.folderPath);

  const runDryRun = async () => {
    if (!canRun) return;
    setRunning(true);
    setError(null);
    try {
      const response = await sampleOperation(
        "edit_captions",
        context.folderPath,
        {
          thinking: supportedThinking(
            value.thinking,
            context.visionInfo?.thinkingChoices ?? UNKNOWN_THINKING_CHOICES,
          ),
          preserve_thinking: value.preserve_thinking,
          instruction: value.instruction.trim(),
          vision: value.vision,
          sysprompt_placement: value.sysprompt_placement,
          backup: value.backup ?? true,
        },
        context.paths,
      );
      setResult(response);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="job-dry-run">
      <div className="job-dry-run__head">
        <p className="job-sample-note">
          Rewrites up to three captions with these settings. Nothing is written.
        </p>
        <Button
          size="xs"
          icon={iconSparkles}
          busy={running}
          busyLabel="Running..."
          disabled={!canRun}
          onClick={() => void runDryRun()}
        >
          {result ? "Dry run again" : "Dry run"}
        </Button>
      </div>
      {error && (
        <p className="field__hint field__hint--error" role="alert">
          {error}
        </p>
      )}
      {result && result.samples.length > 0 && (
        <div className="job-diffs">
          {result.samples.map((sample) => (
            <div key={sample.name} className="job-diff-row">
              <b className="job-diff-row__name">{sample.name}</b>
              {sample.error ? (
                <p className="field__hint field__hint--error">{sample.error}</p>
              ) : (
                <CaptionSampleDiff before={sample.before} after={sample.after ?? ""} />
              )}
            </div>
          ))}
        </div>
      )}
      {result && result.samples.length === 0 && (
        <p className="job-sample-note">No readable captions to preview.</p>
      )}
    </div>
  );
}

const DEFAULT_EDIT_CAPTIONS = emptyAutomationSettings("").edit_captions;

export const editCaptionsOperation = defineOperation({
  id: "edit_captions",
  description: "A model rewrites each caption to your instruction.",
  Form: EditCaptionsForm,
  Sample: EditCaptionsSample,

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
});
