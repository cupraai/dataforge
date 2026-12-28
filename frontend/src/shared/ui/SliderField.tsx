import { useId } from "react";
import { classNames } from "@/shared/lib/classNames";
import { Slider } from "@/shared/ui/Slider";
import { ValueField } from "@/shared/ui/ValueField";

interface SliderFieldProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  /** The value that means "unchanged": the fill starts there and a double click returns to it. */
  rest?: number;
  /** The value as it reads beside the label, e.g. `2.00 MP`. */
  format: (value: number) => string;
  /** Reads a typed value back; with it the value can be typed and dragged as well. */
  parse?: (text: string) => number | null;
  disabled?: boolean;
  className?: string;
  onChange: (value: number) => void;
}

/** A slider as a form field: name and value on one line, the full-width track below. */
export function SliderField({
  label,
  value,
  min,
  max,
  step = 1,
  rest = min,
  format,
  parse,
  disabled = false,
  className,
  onChange,
}: SliderFieldProps) {
  const id = useId();
  const text = format(value);

  return (
    <div
      className={classNames("slider-field", value !== rest && "slider-field--set", className)}
      data-disabled={disabled || undefined}
    >
      <label htmlFor={id} className="slider-field__label">
        {label}
      </label>
      {parse ? (
        <ValueField
          className="slider-field__value"
          label={`${label} value`}
          min={min}
          max={max}
          step={step}
          unit={{ format, parse }}
          value={value}
          disabled={disabled}
          onChange={(next) => onChange(next)}
        />
      ) : (
        <output htmlFor={id} className="slider-field__value">
          {text}
        </output>
      )}
      <Slider
        id={id}
        min={min}
        max={max}
        step={step}
        origin={rest}
        value={Math.min(max, Math.max(min, value))}
        aria-valuetext={text}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.target.value))}
        onDoubleClick={() => onChange(rest)}
      />
    </div>
  );
}
