import {
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { useScrub } from "@/shared/hooks/useScrub";
import { classNames } from "@/shared/lib/classNames";
import { parseNumber, withDecimalPoint } from "@/shared/lib/numberText";

interface NumberFieldProps {
  label?: string;
  /** Accessible name when the visible label is terse (e.g. "W" or "H"). */
  name?: string;
  /** `null` when the field is empty. */
  value: number | null;
  /** `final` is false while the number is being dragged, so a drag can be one undo step. */
  onChange: (value: number | null, final: boolean) => void;
  /** Takes typed text as it stands, for a caller that answers a bad value with `error`. */
  onCommitText?: (text: string) => void;
  /** Clears an externally held invalid text on Escape so enclosing dialogs stay open. */
  onDiscardError?: () => void;
  /** Takes the text with every key, for a form that shows what it leads to; `text` returns it. */
  onText?: (text: string) => void;
  /** Shown in place of the formatted `value`, such as a text the caller refused. */
  text?: string;
  min?: number;
  max?: number;
  step?: number;
  /** How far an arrow key or 4 px of a drag moves, where `step` would take too long. */
  nudge?: number;
  /** Off for a number whose size means nothing, such as a seed, or one that saves at once. */
  scrub?: boolean;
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
  /** Shown while empty. When it is a number, keys and a drag start from it. */
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}

/** What a number can look like while it is being typed. */
const NUMBER_IN_PROGRESS = /^[+-]?\d*[.,]?\d*$/;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function decimalsFor(step: number, digits?: number): number {
  if (digits !== undefined) return digits;
  const fraction = String(step).split(".")[1];
  return fraction ? fraction.length : 0;
}

/** A number to type, to step with ArrowUp and ArrowDown (Shift × 10), or to drag sideways. */
export function NumberField({
  label,
  name,
  value,
  onChange,
  onCommitText,
  onDiscardError,
  onText,
  text,
  min = -Infinity,
  max = Infinity,
  step = 1,
  nudge = step,
  scrub = true,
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
  const inputRef = useRef<HTMLInputElement>(null);

  const dp = decimalsFor(step, digits);
  const formatted = text ?? (value === null ? "" : value.toFixed(dp));
  // The reason is about the committed text, not about the one being typed.
  const error = draft === null ? givenError : undefined;
  const note = error ?? hint;

  const onGrid = (raw: number) => Number((Math.round(raw / step) * step).toFixed(dp));
  const send = (raw: number, final: boolean) => onChange(clamp(onGrid(raw), min, max), final);

  const commitDraft = () => {
    if (draft === null) return;
    const trimmed = withDecimalPoint(draft.trim());
    const parsed = parseNumber(trimmed);
    setDraft(null);
    if (onText) {
      // A half-typed number reads as nothing to the form, and "2.5" may have to be whole.
      const settled = parsed ? String(onGrid(parsed.value)) : "";
      if (settled !== text) onText(settled);
    } else if (onCommitText) onCommitText(trimmed);
    else if (trimmed === "") onChange(null, true);
    else if (parsed) send(parsed.value, true);
  };

  const fallback = clamp(Number(placeholder) || 0, min, max);
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      if (onCommitText) {
        event.preventDefault();
        commitDraft();
        return;
      }
      const input = event.currentTarget;
      // The same key may confirm the dialog around the field, which then needs the new value.
      flushSync(() => input.blur());
      return;
    }
    if (
      event.key === "Escape" &&
      !onText &&
      (draft !== null || (Boolean(givenError) && Boolean(onDiscardError)))
    ) {
      // Prevent native dialog cancel as well as bubbling handlers.
      event.preventDefault();
      event.stopPropagation();
      setDraft(null);
      if (givenError) onDiscardError?.();
      return;
    }
    const direction = event.key === "ArrowUp" ? 1 : event.key === "ArrowDown" ? -1 : 0;
    if (!direction) return;
    event.preventDefault();
    setDraft(null);
    send((value ?? fallback) + direction * nudge * (event.shiftKey ? 10 : 1), true);
  };

  const scrubProps = useScrub({
    inputRef,
    value,
    fallback,
    nudge,
    disabled: disabled || !scrub,
    onScrub: (raw, final) => {
      setDraft(null);
      send(raw, final);
    },
    onCancel: (before) => onChange(before, true),
  });
  const scrubs = scrub && !disabled;

  const labelElement = label ? (
    <label
      {...(above ? scrubProps : undefined)}
      htmlFor={fieldId}
      className={classNames(
        above ? "field__label" : "number-field__label",
        above && scrubs && "number-field__scrub",
      )}
    >
      {label}
    </label>
  ) : null;

  const boxStyle: CSSProperties | undefined =
    width !== undefined ? { width: typeof width === "number" ? `${width}px` : width } : undefined;

  const box = (
    <div
      {...scrubProps}
      className={classNames(
        "number-field",
        size === "sm" && "number-field--sm",
        scrubs && "number-field--scrub",
        Boolean(error) && "number-field--error",
        !above && className,
      )}
      style={boxStyle}
    >
      {!above && labelElement}
      <input
        ref={inputRef}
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
        onChange={(event) => {
          const typed = event.currentTarget.value;
          if (onText && !NUMBER_IN_PROGRESS.test(typed)) return;
          setDraft(typed);
          onText?.(withDecimalPoint(typed));
        }}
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
