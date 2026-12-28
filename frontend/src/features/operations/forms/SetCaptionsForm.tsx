import type { OperationFormProps } from "@/features/operations/defineOperation";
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
