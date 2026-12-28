import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useChanged } from "@/shared/hooks/useChanged";
import { useScrub } from "@/shared/hooks/useScrub";
import { classNames } from "@/shared/lib/classNames";
import type { ValueUnit } from "@/shared/lib/numberText";

interface ValueFieldProps {
  /** The field's accessible name. */
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  /** How far an arrow key or 4 px of a drag moves, where `step` would take too long. */
  nudge?: number;
  unit: ValueUnit;
  /** Several values are shown and differ; `value` is the first one's. */
  mixed?: boolean;
  disabled?: boolean;
  className?: string;
  /** `final` is false while the value is being dragged, so a drag can be one undo step. */
  onChange: (value: number, final: boolean) => void;
}

/** `value` moved onto the grid of steps from `min`, and inside the range. */
function snap(value: number, min: number, max: number, step: number): number {
  const stepped = min + Math.round((value - min) / step) * step;
  return Number(Math.min(max, Math.max(min, stepped)).toFixed(10));
}

/**
 * The value beside a slider, with its unit: read as text, and typed, stepped with arrows or dragged
 * sideways in place. Typed text applies when the field is left, as Enter does; Escape reverts.
 */
export function ValueField({
  label,
  value,
  min,
  max,
  step,
  nudge = step,
  unit,
  mixed = false,
  disabled = false,
  className,
  onChange,
}: ValueFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const shown = mixed ? "" : unit.format(value);
  const [text, setText] = useState(shown);
  const [invalid, setInvalid] = useState(false);
  if (useChanged(shown)) {
    setText(shown);
    setInvalid(false);
  }
  const scrubProps = useScrub({
    inputRef,
    value,
    nudge,
    disabled,
    onScrub: (raw, final) => onChange(snap(raw, min, max, step), final),
    onCancel: (before) => onChange(before, true),
  });

  const apply = () => {
    if (text.trim() === shown) return;
    const parsed = unit.parse(text);
    setInvalid(false);
    if (parsed === null) return setText(shown);
    const next = snap(parsed, min, max, step);
    setText(unit.format(next));
    onChange(next, true);
  };
  return (
    <input
      {...scrubProps}
      ref={inputRef}
      type="text"
      className={classNames("value-field", className)}
      value={text}
      placeholder={mixed ? "Mixed" : undefined}
      aria-label={label}
      aria-invalid={invalid || undefined}
      spellCheck={false}
      autoComplete="off"
      disabled={disabled}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => {
        setText(event.target.value);
        setInvalid(false);
      }}
      onBlur={apply}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          const input = event.currentTarget;
          const unreadable = text.trim() !== shown && unit.parse(text) === null;
          // Ctrl+Enter goes on to run what the field belongs to, which needs the new value.
          if (unreadable || !(event.ctrlKey || event.metaKey)) event.preventDefault();
          if (unreadable) setInvalid(true);
          else flushSync(() => input.blur());
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          setText(shown);
          setInvalid(false);
        } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
          event.preventDefault();
          const delta = nudge * (event.shiftKey ? 10 : 1) * (event.key === "ArrowUp" ? 1 : -1);
          const next = snap(value + delta, min, max, step);
          if (next !== value) onChange(next, true);
        }
      }}
    />
  );
}
