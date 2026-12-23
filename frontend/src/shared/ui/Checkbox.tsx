import { useEffect, useId, useRef, type ReactNode } from "react";
import { classNames } from "@/shared/lib/classNames";

interface CheckboxProps {
  label: ReactNode;
  /** Rendered under the label and announced as its description. */
  hint?: ReactNode;
  checked: boolean;
  /** Partial selection (mixed state); shown as a horizontal dash. */
  indeterminate?: boolean;
  /** `checkbox` for options applied on submit; `switch` for settings that act at once. */
  variant?: "checkbox" | "switch";
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  /** Layout classes for the wrapper, which is a field and spaces itself like one. */
  className?: string;
}

export function Checkbox({
  label,
  hint,
  checked,
  indeterminate = false,
  variant = "checkbox",
  disabled = false,
  onChange,
  className,
}: CheckboxProps) {
  const id = useId();
  const labelId = `${id}-label`;
  const hintId = `${id}-hint`;
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.indeterminate = variant === "checkbox" && indeterminate;
    }
  }, [indeterminate, variant]);

  if (variant === "switch") {
    return (
      <div className={classNames("field field--check", className)}>
        <label className="switch" htmlFor={id}>
          <span className="switch__copy">
            <span id={labelId} className="switch__label">
              {label}
            </span>
            {hint && (
              <span id={hintId} className="switch__hint">
                {hint}
              </span>
            )}
          </span>
          <input
            ref={inputRef}
            id={id}
            type="checkbox"
            role="switch"
            aria-checked={checked}
            // The label wraps the hint too; only the first line names the switch.
            aria-labelledby={labelId}
            className="switch__input"
            checked={checked}
            disabled={disabled}
            aria-describedby={hint ? hintId : undefined}
            onChange={(event) => onChange(event.target.checked)}
          />
          <span className="switch__track" aria-hidden="true" />
        </label>
      </div>
    );
  }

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
