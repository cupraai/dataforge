import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { iconRotateCcw } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import type { AppSettingKey } from "@/shared/types";
import { Field, TextInput } from "@/shared/ui/Field";
import { IconButton } from "@/shared/ui/IconButton";
import { NumberField } from "@/shared/ui/NumberField";
import { SliderField } from "@/shared/ui/SliderField";
import { Tooltip } from "@/shared/ui/Tooltip";
import type { SettingRefusal } from "@/features/settings/useAppSettings";
import { useDeferredSave } from "./useDeferredSave";
import {
  savedText,
  SETTING_FIELDS,
  type SettingField,
  type SettingState,
} from "@/entities/service/settingsForm";

export interface SettingInputProps {
  settingKey: AppSettingKey;
  state: SettingState;
  refusal?: SettingRefusal;
  /** A control beside the text field, such as a menu that fills it. */
  beside?: ReactNode;
  /** Every keystroke of a text field, before it is saved. */
  onEdit?: (text: string) => void;
  onSave: (text: string) => void;
  onReset: () => void;
}

function fallbackName(state: SettingState): string {
  return state.fallback_source === "env" ? "the .env value" : "the default";
}

/** Where the value comes from, in words, with the way back once it is the user's own. */
function SettingSource({
  id,
  field,
  state,
  onReset,
}: {
  id?: string;
  field: SettingField;
  state: SettingState;
  onReset: () => void;
}) {
  if (state.source !== "saved") {
    const words = state.source === "env" ? ".env" : "is_set" in state ? "Not set" : "Default";
    return (
      <Tooltip content={state.source === "env" ? "From .env or the environment" : undefined}>
        <span id={id} className="setting-source">
          {words}
        </span>
      </Tooltip>
    );
  }
  const target =
    "value" in state ? `${fallbackName(state)}, ${state.fallback}` : fallbackName(state);
  return (
    <span className="setting-source setting-source--saved">
      <span id={id}>Saved</span>
      <IconButton
        icon={iconRotateCcw}
        label={`Reset ${field.label}`}
        tooltip={`Reset to ${target}`}
        size="2xs"
        variant="ghost"
        onClick={onReset}
      />
    </span>
  );
}

function TextSetting({
  settingKey,
  state,
  refusal,
  beside,
  onEdit,
  onSave,
  onReset,
}: SettingInputProps) {
  const field = SETTING_FIELDS[settingKey];
  const sourceId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const secret = field.kind === "secret";

  const commit = () => {
    if (draft === null) return;
    setDraft(null);
    onSave(draft);
  };
  // Closing the dialog removes a field without a blur, so what was typed is saved here.
  const commitRef = useRef(commit);
  useEffect(() => {
    commitRef.current = commit;
  });
  useEffect(() => () => commitRef.current(), []);

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      commit();
    } else if (event.key === "Escape" && (draft !== null || refusal !== undefined)) {
      // The first Escape takes back what was typed or refused; the next closes the dialog.
      event.preventDefault();
      event.stopPropagation();
      setDraft(null);
      onEdit?.(savedText(state));
    }
  };

  const input = (control: { id: string; "aria-describedby"?: string; "aria-invalid"?: true }) => (
    <TextInput
      {...control}
      aria-describedby={[sourceId, control["aria-describedby"]].filter(Boolean).join(" ")}
      type={secret ? "password" : field.kind === "url" ? "url" : "text"}
      spellCheck={false}
      autoComplete={secret ? "new-password" : "off"}
      placeholder={
        "value" in state ? String(state.fallback) : state.is_set ? "Saved key is hidden" : "No key"
      }
      value={draft ?? refusal?.text ?? savedText(state)}
      onChange={(event) => {
        setDraft(event.target.value);
        onEdit?.(event.target.value);
      }}
      onBlur={commit}
      onKeyDown={handleKeyDown}
    />
  );

  return (
    <Field
      label={field.label}
      labelEnd={<SettingSource id={sourceId} field={field} state={state} onReset={onReset} />}
      error={draft === null ? refusal?.message : undefined}
    >
      {(control) =>
        beside ? (
          <div className="setting-combo">
            {input(control)}
            {beside}
          </div>
        ) : (
          input(control)
        )
      }
    </Field>
  );
}

type NumberState = Extract<SettingState, { minimum: number }>;

function NumberSetting({
  settingKey,
  state,
  refusal,
  onEdit,
  onSave,
  onReset,
}: SettingInputProps & { state: NumberState }) {
  const field = SETTING_FIELDS[settingKey];
  const saveNow = (next: string) => (next ? onSave(next) : onReset());
  // Text rather than a number, so a refused entry stays as it was typed.
  const [text, change, cancel] = useDeferredSave(refusal?.text ?? savedText(state), saveNow);
  const typed = Number(text);

  return (
    <NumberField
      above
      label={field.label}
      labelEnd={<SettingSource field={field} state={state} onReset={onReset} />}
      min={state.minimum}
      max={state.maximum ?? undefined}
      step={field.kind === "decimal" ? 0.1 : 1}
      nudge={field.step}
      unit={field.unit}
      scrub={false}
      placeholder={String(state.fallback)}
      error={text === refusal?.text ? refusal.message : undefined}
      value={Number.isFinite(typed) ? typed : state.value}
      text={text}
      onChange={(next) => change(next === null ? "" : String(next))}
      onCommitText={(next) => {
        cancel();
        saveNow(next);
      }}
      onDiscardError={() => {
        cancel();
        onEdit?.(savedText(state));
      }}
    />
  );
}

function SliderSetting({
  settingKey,
  state,
  refusal,
  onSave,
}: SettingInputProps & { state: NumberState }) {
  const field = SETTING_FIELDS[settingKey];
  const slider = field.slider!;
  const scale = slider.scale ?? 1;
  const [stored, change] = useDeferredSave(state.value, (next) => onSave(String(next)));

  return (
    <div className={classNames("setting-slider", refusal && "setting-slider--refused")}>
      <SliderField
        label={field.label}
        min={slider.min}
        max={slider.max}
        step={slider.step}
        rest={state.fallback / scale}
        value={stored / scale}
        format={slider.format}
        onChange={(value) =>
          change(scale === 1 ? Number(value.toFixed(3)) : Math.round(value * scale))
        }
      />
      {refusal && (
        <p className="field__hint field__hint--error" role="alert">
          {refusal.message}
        </p>
      )}
    </div>
  );
}

/** One setting: its control, where its value comes from, and a way back to the default. */
export function SettingInput(props: SettingInputProps) {
  const { state } = props;
  if (!("minimum" in state)) return <TextSetting {...props} />;
  return SETTING_FIELDS[props.settingKey].slider ? (
    <SliderSetting {...props} state={state} />
  ) : (
    <NumberSetting {...props} state={state} />
  );
}
