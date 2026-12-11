import { useState } from "react";

interface SizeNumberFieldProps {
  label: string;
  value: number;
  min: number;
  step: number;
  disabled: boolean;
  className: string;
  /**
   * Typing commits on blur or Enter rather than per keystroke, where a partial number would show
   * (a crop collapsing to 9 px on the way to 960). Steps by arrow or spinner still commit at once.
   */
  commitOnBlur?: boolean;
  onCommit: (value: number) => void;
}

/** A keystroke or paste, as opposed to a step by arrow key or spinner. */
function isTyping(event: Event): boolean {
  const { inputType } = event as InputEvent;
  return typeof inputType === "string" && /^(insert(?!Replacement)|delete)/.test(inputType);
}

export function SizeNumberField({
  label,
  value,
  min,
  step,
  disabled,
  className,
  commitOnBlur = false,
  onCommit,
}: SizeNumberFieldProps) {
  const [typed, setTyped] = useState<string | null>(null);
  const commit = (text: string) => {
    const parsed = Number(text);
    if (text !== "" && Number.isFinite(parsed) && parsed >= min) onCommit(parsed);
  };

  return (
    <label className={className}>
      <span>{label}</span>
      <input
        type="number"
        min={min}
        step={step}
        value={typed ?? value}
        disabled={disabled}
        onChange={(event) => {
          const text = event.target.value;
          setTyped(text);
          if (!commitOnBlur || !isTyping(event.nativeEvent)) commit(text);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && typed !== null) commit(typed);
        }}
        onBlur={() => {
          if (typed !== null) commit(typed);
          setTyped(null);
        }}
      />
    </label>
  );
}
