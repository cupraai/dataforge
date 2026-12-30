import { useId, type ReactNode } from "react";
import { classNames } from "@/shared/lib/classNames";

interface SwitchProps {
  label: ReactNode;
  /** Rendered under the label and announced as its description. */
  hint?: ReactNode;
  checked: boolean;
  /** md for settings rows and side panels; sm for compact inline header toggles. */
  size?: "md" | "sm";
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  /** Layout classes for the wrapper, which is a field and spaces itself like one. */
  className?: string;
}

/** Immediate on/off control for settings and live modes that act without a submit button. */
export function Switch({
  label,
  hint,
  checked,
  size = "md",
  disabled = false,
  onChange,
  className,
}: SwitchProps) {
  const id = useId();
  const labelId = `${id}-label`;
  const hintId = `${id}-hint`;

  return (
    <div className={classNames("field field--check", className)}>
      <label className={classNames("switch", size === "sm" && "switch--sm")} htmlFor={id}>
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
