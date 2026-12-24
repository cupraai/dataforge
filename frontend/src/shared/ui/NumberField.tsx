import {
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { classNames } from "@/shared/lib/classNames";

interface NumberFieldProps {
  label?: string;
  /** Accessible name when the visible label is terse (e.g. "W" or "H"). */
  name?: string;
  /** `null` when the field is empty. */
  value: number | null;
  onChange: (value: number | null) => void;
  /** Takes typed text as it stands, for a caller that answers a bad value with `error`. */
  onCommitText?: (text: string) => void;
  /** Shown in place of the formatted `value`, such as a text the caller refused. */
  text?: string;
  min?: number;
  max?: number;
  step?: number;
  /** How far an arrow key or a scrub moves, where `step` would take too long. */
  nudge?: number;
  /** Trailing unit inside the field, such as "px" or "s". */
  unit?: string;
  digits?: number;
  id?: string;
  size?: "md" | "sm";
  width?: number | string;
  /** Places the label above the box (form rhythm) instead of inside it (editor pairs). */
  above?: boolean;
  hint?: ReactNode;
  error?: ReactNode;
  /** Small action at the right end of the label row when `above` is set. */
  labelEnd?: ReactNode;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}

const SCRUB_PX_PER_STEP = 4;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function decimalsFor(step: number, digits?: number): number {
  if (digits !== undefined) return digits;
  const fraction = String(step).split(".")[1];
  return fraction ? fraction.length : 0;
}

/**
 * Numeric input that accepts typing, ArrowUp/ArrowDown stepping (Shift × 10), and horizontal
 * pointer scrubbing on its label.
 */
export function NumberField({
  label,
  name,
  value,
  onChange,
  onCommitText,
  text,
  min = -Infinity,
  max = Infinity,
  step = 1,
  nudge = step,
  unit,
  digits,
  id: givenId,
  size = "md",
  width,
  above = false,
  hint,
  error: givenError,
  labelEnd,
  placeholder = "Any",
  disabled = false,
  className,
}: NumberFieldProps) {
  const autoId = useId();
  const fieldId = givenId ?? autoId;
  const noteId = `${fieldId}-note`;
  const [draft, setDraft] = useState<string | null>(null);
  const scrubStartRef = useRef<{ x: number; start: number } | null>(null);

  const dp = decimalsFor(step, digits);
  const formatted = text ?? (value === null ? "" : value.toFixed(dp));
  // The reason is about the committed text, not about the one being typed.
  const error = draft === null ? givenError : undefined;
  const note = error ?? hint;

  const commitNumber = (raw: number) => {
    const snapped = Math.round(raw / step) * step;
    const clamped = clamp(snapped, min, max);
    onChange(Number(clamped.toFixed(dp)));
  };

  const commitDraft = () => {
    if (draft === null) return;
    const trimmed = draft.trim();
    setDraft(null);
    if (onCommitText) {
      onCommitText(trimmed);
      return;
    }
    if (trimmed === "") {
      onChange(null);
      return;
    }
    const parsed = Number.parseFloat(trimmed);
    if (!Number.isNaN(parsed)) commitNumber(parsed);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.currentTarget.blur();
      return;
    }
    if (event.key === "Escape" && draft !== null) {
      event.stopPropagation();
      setDraft(null);
      return;
    }
    const direction = event.key === "ArrowUp" ? 1 : event.key === "ArrowDown" ? -1 : 0;
    if (!direction) return;
    event.preventDefault();
    setDraft(null);
    const multiplier = event.shiftKey ? 10 : 1;
    commitNumber((value ?? 0) + direction * nudge * multiplier);
  };

  const handleScrubDown = (event: PointerEvent<HTMLLabelElement>) => {
    if (disabled || event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    scrubStartRef.current = { x: event.clientX, start: value ?? 0 };
  };

  const handleScrubMove = (event: PointerEvent<HTMLLabelElement>) => {
    const scrub = scrubStartRef.current;
    if (!scrub) return;
    const steps = Math.round((event.clientX - scrub.x) / SCRUB_PX_PER_STEP);
    setDraft(null);
    commitNumber(scrub.start + steps * nudge);
  };

  const handleScrubUp = (event: PointerEvent<HTMLLabelElement>) => {
    if (!scrubStartRef.current) return;
    scrubStartRef.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const labelElement = label ? (
    <label
      htmlFor={fieldId}
      className={classNames(
        above ? "field__label" : "number-field__label",
        !disabled && "number-field__scrub",
      )}
      onPointerDown={handleScrubDown}
      onPointerMove={handleScrubMove}
      onPointerUp={handleScrubUp}
      onPointerCancel={handleScrubUp}
    >
      {label}
    </label>
  ) : null;

  const boxStyle: CSSProperties | undefined =
    width !== undefined ? { width: typeof width === "number" ? `${width}px` : width } : undefined;

  const box = (
    <div
      className={classNames(
        "number-field",
        size === "sm" && "number-field--sm",
        above && "number-field--form",
        Boolean(error) && "number-field--error",
        !above && className,
      )}
      style={boxStyle}
    >
      {!above && labelElement}
      <input
        id={fieldId}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        className="number-field__input"
        aria-label={name ?? label}
        aria-describedby={above && note ? noteId : undefined}
        aria-invalid={error ? true : undefined}
        value={draft ?? formatted}
        placeholder={placeholder}
        disabled={disabled}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onBlur={commitDraft}
        onKeyDown={handleKeyDown}
      />
      {unit && <span className="number-field__unit">{unit}</span>}
    </div>
  );

  if (!above) return box;

  return (
    <div className={classNames("field", className)}>
      {labelElement &&
        (labelEnd ? (
          <div className="field__label-row">
            {labelElement}
            {labelEnd}
          </div>
        ) : (
          labelElement
        ))}
      {box}
      {note && (
        <p
          id={noteId}
          className={classNames("field__hint", Boolean(error) && "field__hint--error")}
          role={error ? "alert" : undefined}
        >
          {note}
        </p>
      )}
    </div>
  );
}
