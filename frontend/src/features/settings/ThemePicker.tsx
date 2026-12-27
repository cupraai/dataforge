import { useId } from "react";
import { setThemePreference, useThemePreference } from "@/entities/preferences/theme";
import { classNames } from "@/shared/lib/classNames";
import type { ThemePreference } from "@/shared/types";

const OPTIONS: ReadonlyArray<{ value: ThemePreference; label: string }> = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "System" },
];

/** The color schemes as tiles, each with a small sketch of the app in it. */
export function ThemePicker() {
  const name = useId();
  const value = useThemePreference();

  return (
    <div className="theme-picker" role="radiogroup" aria-label="Color scheme">
      {OPTIONS.map((option) => (
        <label
          key={option.value}
          className={classNames("theme-option", value === option.value && "theme-option--selected")}
        >
          <input
            type="radio"
            name={name}
            className="theme-option__input"
            value={option.value}
            checked={value === option.value}
            onChange={() => setThemePreference(option.value)}
          />
          <span
            className={`theme-option__sketch theme-option__sketch--${option.value}`}
            aria-hidden="true"
          >
            <i />
            <i />
            <i />
          </span>
          {option.label}
        </label>
      ))}
    </div>
  );
}
