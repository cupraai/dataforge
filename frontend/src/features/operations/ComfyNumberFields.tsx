import { inputNudge, parseInput } from "@/entities/operation/comfyInputs";
import type { ComfyPresetInput } from "@/shared/types";
import { NumberField } from "@/shared/ui/NumberField";

interface TextNumberProps {
  text: string;
  disabled: boolean;
  onChange: (text: string) => void;
}

/** A number of a preset, as text. Empty runs the saved value, which a drag starts from. */
export function ComfyInputNumber({
  input,
  text,
  disabled,
  onChange,
}: TextNumberProps & { input: ComfyPresetInput }) {
  const usual = Number(input.default);
  const parsed = parseInput(input, text);
  return (
    <NumberField
      above
      label={input.name}
      value={typeof parsed === "number" ? parsed : null}
      text={text}
      placeholder={String(input.default)}
      // Below zero makes no sense for most inputs, but it can still be typed.
      min={usual >= 0 ? 0 : undefined}
      step={input.kind === "integer" ? 1 : 0.01}
      nudge={inputNudge(input.kind, usual)}
      disabled={disabled}
      onChange={(value) => onChange(value === null ? "" : String(value))}
      onText={onChange}
    />
  );
}

export function SeedField({
  text,
  placeholder,
  disabled,
  onChange,
}: TextNumberProps & { placeholder: string }) {
  return (
    <NumberField
      above
      label="Seed"
      scrub={false}
      value={text ? Number(text) : null}
      text={text}
      placeholder={placeholder}
      min={0}
      disabled={disabled}
      onChange={(value) => onChange(value === null ? "" : String(value))}
      onText={(typed) => onChange(typed.replace(/\D/g, ""))}
    />
  );
}
