import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import { defineOperation, type OperationFormProps } from "@/features/operations/defineOperation";
import type { SetCaptionsRunSettings } from "@/shared/types";
import { CaptionFormatField } from "@/features/operations/forms/CaptionFormControls";
import { Checkbox } from "@/shared/ui/Checkbox";
import { Field, TextArea } from "@/shared/ui/Field";

export function SetCaptionsForm({ value, onChange, disabled }: OperationFormProps<"set_captions">) {
  return (
    <>
      <CaptionFormatField
        value={value.caption_format}
        disabled={disabled}
        onChange={(caption_format) => onChange({ caption_format })}
      />
      <Field label="Caption text">
        {(control) => (
          <TextArea
            {...control}
            rows={4}
            value={value.caption}
            disabled={disabled}
            placeholder="e.g. a scenic mountain landscape at sunset"
            onChange={(event) => onChange({ caption: event.target.value })}
          />
        )}
      </Field>
      <Checkbox
        label="Overwrite existing captions"
        hint="Asked every time, never remembered."
        checked={Boolean(value.overwrite)}
        disabled={disabled}
        onChange={(overwrite) => onChange({ overwrite })}
      />
    </>
  );
}

const DEFAULT_SET_CAPTIONS = emptyAutomationSettings("").set_captions;

export const setCaptionsOperation = defineOperation({
  id: "set_captions",
  description: "Gives every file the same caption.",
  Form: SetCaptionsForm,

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
});
