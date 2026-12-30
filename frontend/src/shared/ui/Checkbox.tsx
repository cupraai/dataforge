import { useEffect, useId, useRef, type ReactNode } from "react";
import { classNames } from "@/shared/lib/classNames";

interface CheckboxProps {
  label: ReactNode;
  /** Rendered under the label and announced as its description. */
  hint?: ReactNode;
  checked: boolean;
  /** Partial selection (mixed state); shown as a horizontal dash. */
  indeterminate?: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  /** Layout classes for the wrapper, which is a field and spaces itself like one. */
  className?: string;
}

/** Deferred option applied on submit, or a multi-select choice from a set. */
export function Checkbox({
  label,
  hint,
  checked,
  indeterminate = false,
  disabled = false,
  onChange,
  className,
}: CheckboxProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.indeterminate = indeterminate;
    }
  }, [indeterminate]);

  return (
    <div className={classNames("field field--check", className)}>
      <label className="checkbox" htmlFor={id}>
        <input
          ref={inputRef}
          id={id}
          type="checkbox"
          className="checkbox__input"
          checked={checked}
          disabled={disabled}
          aria-describedby={hint ? hintId : undefined}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span className="checkbox__box" aria-hidden="true" />
        <span className="checkbox__label">{label}</span>
      </label>
      {hint && (
        <p id={hintId} className="field__hint">
          {hint}
        </p>
      )}
    </div>
  );
}
