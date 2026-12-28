import { parseInput } from "@/entities/operation/comfyInputs";
import type { ComfyInputValue } from "@/shared/types";
import { TextInput } from "@/shared/ui/Field";
import { NumberField } from "@/shared/ui/NumberField";
import { Select } from "@/shared/ui/Select";
import { shownValue, type Setting } from "@/workspaces/studio/lib/settings";

interface SettingFieldProps {
  setting: Setting;
  value: ComfyInputValue | undefined;
  /** Runs while the field is empty. */
  fallback: string;
  /** Shows the name inside the field, where no label stands beside it. */
  named?: boolean;
  /** Null empties the field. */
  onChange: (value: ComfyInputValue | null) => void;
}

/** One value a workflow takes, by the kind of its node. */
export function SettingField({
  setting,
  value,
  fallback,
  named = false,
  onChange,
}: SettingFieldProps) {
  const { name, kind } = setting;
  const text = shownValue(value);
  if (kind === "boolean") {
    return (
      <label className="studio-field">
        {named && <span>{name}</span>}
        <Select
          size="sm"
          aria-label={name}
          value={text}
          onChange={(event) => {
            const chosen = event.currentTarget.value;
            onChange(chosen ? chosen === "On" : null);
          }}
        >
          <option value="">{fallback}, as set</option>
          <option value="On">On</option>
          <option value="Off">Off</option>
        </Select>
      </label>
    );
  }
  if (kind === "text") {
    return (
      <label className="studio-field studio-field--text">
        {named && <span>{name}</span>}
        <TextInput
          size="sm"
          aria-label={name}
          value={text}
          placeholder={fallback}
          onChange={(event) => onChange(event.target.value || null)}
        />
      </label>
    );
  }
  const whole = kind === "integer";
  return (
    <NumberField
      size="sm"
      label={named ? name : undefined}
      name={name}
      value={typeof value === "number" ? value : null}
      text={text}
      placeholder={fallback}
      step={whole ? 1 : 0.01}
      nudge={whole ? 1 : 0.5}
      onChange={onChange}
      onCommitText={(typed) => {
        const parsed = parseInput({ name, kind, default: 0 }, typed.replace(",", "."));
        // A text that is no number leaves the value as it was.
        if (parsed !== undefined) onChange(parsed);
      }}
    />
  );
}
