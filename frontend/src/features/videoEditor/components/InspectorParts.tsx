import { useId, useRef, useState, type ReactNode } from "react";
import type { SliderUnit } from "@/features/videoEditor/lib/sliderUnits";
import type { Clip } from "@/features/videoEditor/lib/timeline";
import { useChanged } from "@/shared/hooks/useChanged";
import { iconRotateCcw, type AppIcon } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import type { ShortcutDefinition } from "@/shared/lib/shortcuts";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { Slider } from "@/shared/ui/Slider";
import { Tooltip } from "@/shared/ui/Tooltip";

/** ``final`` is false while a control is still being dragged; only the final edit is recorded. */
export type ClipEdit = (patch: Partial<Clip>, final: boolean) => void;

/** What the inspector is about: a clip, a dissolve, several clips or the project. */
export function InspectorHead({
  icon,
  title,
  meta,
  actions,
}: {
  icon: AppIcon;
  title: string;
  meta: string;
  /** ``HeadAction`` buttons for what applies to all of it. */
  actions?: ReactNode;
}) {
  return (
    <header className="video-editor__head">
      <span className="video-editor__head-icon" aria-hidden="true">
        <Icon icon={icon} />
      </span>
      <div className="video-editor__head-text">
        <Tooltip content={title} whenTruncated>
          <h2 className="video-editor__head-title">{title}</h2>
        </Tooltip>
        <Tooltip content={meta} whenTruncated>
          <p className="video-editor__head-meta">{meta}</p>
        </Tooltip>
      </div>
      {actions}
    </header>
  );
}

export function HeadAction({
  icon,
  label,
  shortcut,
  danger = false,
  disabled = false,
  onClick,
}: {
  icon: AppIcon;
  label: string;
  shortcut?: ShortcutDefinition;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <IconButton
      icon={icon}
      label={label}
      shortcut={shortcut}
      size="sm"
      variant="ghost"
      tone={danger ? "danger" : undefined}
      disabled={disabled}
      onClick={onClick}
    />
  );
}

/** A group of settings; ``end`` sits beside its title. */
export function Section({
  title,
  end,
  children,
}: {
  title?: string;
  end?: ReactNode;
  children: ReactNode;
}) {
  const titleId = useId();
  return (
    <section className="video-editor__section" aria-labelledby={title ? titleId : undefined}>
      {title && (
        <header className="video-editor__section-head">
          <h3 id={titleId}>{title}</h3>
          {end}
        </header>
      )}
      {children}
    </section>
  );
}

/** Stays in place while there is nothing to reset, so the head does not move. */
export function ResetSection({
  label,
  disabled,
  onClick,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <IconButton
      icon={iconRotateCcw}
      label={label}
      size="sm"
      variant="ghost"
      disabled={disabled}
      onClick={onClick}
    />
  );
}

export function Hint({ children }: { children: ReactNode }) {
  return <p className="video-editor__hint">{children}</p>;
}

interface InspectorSliderProps {
  label: string;
  /** The accessible name, where the title above says part of what ``label`` leaves out. */
  name?: string;
  /** What the setting does, where its label alone is too short. */
  hint?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: SliderUnit;
  onChange: (value: number, final: boolean) => void;
  /** The untouched value: the fill grows from it, and the reset button returns to it. */
  resting?: number;
  /** Several clips are shown and differ; ``value`` is the first one's. */
  mixed?: boolean;
  /** A toggle at the end of the row: a keyframe diamond, or a track's speech mark. */
  trailing?: ReactNode;
}

/**
 * One setting in one line: name, slider, value to type, and reset. A release or key records one
 * undo step; only a moved slider commits, or rounding would change the value and clear redo.
 */
export function InspectorSlider({
  label,
  name = label,
  hint,
  value,
  min,
  max,
  step,
  unit,
  onChange,
  resting,
  mixed = false,
  trailing,
}: InspectorSliderProps) {
  const id = useId();
  const movedRef = useRef(false);
  const settle = (event: { currentTarget: HTMLInputElement }) => {
    if (!movedRef.current) return;
    movedRef.current = false;
    onChange(Number(event.currentTarget.value), true);
  };
  const clamped = Math.min(max, Math.max(min, value));
  const changed = !mixed && resting !== undefined && Math.abs(clamped - resting) > step / 2;
  const reset = () => {
    if (resting !== undefined && changed) onChange(resting, true);
  };
  return (
    <div
      className={classNames(
        "video-editor__row",
        changed && "video-editor__row--changed",
        mixed && "video-editor__row--mixed",
        trailing !== undefined && "video-editor__row--keyed",
      )}
    >
      <Tooltip content={hint ?? (changed ? "Double-click to reset" : undefined)} placement="left">
        <label className="video-editor__row-label" htmlFor={id} onDoubleClick={reset}>
          {label}
        </label>
      </Tooltip>
      <Slider
        id={id}
        size="sm"
        origin={resting !== undefined && resting >= min && resting <= max ? resting : min}
        min={min}
        max={max}
        step={step}
        value={clamped}
        aria-label={name === label ? undefined : name}
        aria-valuetext={mixed ? "Mixed" : unit.format(clamped)}
        onChange={(event) => {
          movedRef.current = true;
          onChange(Number(event.target.value), false);
        }}
        onDoubleClick={reset}
        onPointerUp={settle}
        onKeyUp={settle}
        onBlur={settle}
      />
      <ValueField
        label={`${name} value`}
        className="video-editor__row-value"
        value={clamped}
        min={min}
        max={max}
        step={step}
        unit={unit}
        mixed={mixed}
        onCommit={(next) => onChange(next, true)}
      />
      {changed ? (
        <IconButton
          icon={iconRotateCcw}
          label={`Reset ${name}`}
          size="2xs"
          variant="ghost"
          className="video-editor__row-reset"
          onClick={reset}
        />
      ) : (
        <span aria-hidden="true" />
      )}
      {trailing}
    </div>
  );
}

/** ``value`` moved onto the slider's grid of steps and inside its range. */
function snap(value: number, min: number, max: number, step: number): number {
  const stepped = min + Math.round((value - min) / step) * step;
  return Number(Math.min(max, Math.max(min, stepped)).toFixed(10));
}

/**
 * Typed value, clamped to the `step` grid when the field is left, which Enter does; Escape reverts
 * and arrows step.
 */
export function ValueField({
  label,
  value,
  min,
  max,
  step,
  unit,
  mixed = false,
  className,
  onCommit,
}: {
  /** The field's accessible name. */
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: SliderUnit;
  mixed?: boolean;
  className: string;
  onCommit: (value: number) => void;
}) {
  const shown = mixed ? "" : unit.format(value);
  const [text, setText] = useState(shown);
  const [invalid, setInvalid] = useState(false);
  if (useChanged(shown)) {
    setText(shown);
    setInvalid(false);
  }

  const apply = () => {
    if (text.trim() === shown) return;
    const parsed = unit.parse(text);
    setInvalid(false);
    if (parsed === null) return setText(shown);
    const next = snap(parsed, min, max, step);
    setText(unit.format(next));
    onCommit(next);
  };
  return (
    <input
      className={className}
      value={text}
      placeholder={mixed ? "Mixed" : undefined}
      aria-label={label}
      aria-invalid={invalid || undefined}
      spellCheck={false}
      autoComplete="off"
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => {
        setText(event.target.value);
        setInvalid(false);
      }}
      onBlur={apply}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          if (text.trim() !== shown && unit.parse(text) === null) setInvalid(true);
          else event.currentTarget.blur();
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          setText(shown);
          setInvalid(false);
        } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
          event.preventDefault();
          const delta = step * (event.shiftKey ? 10 : 1) * (event.key === "ArrowUp" ? 1 : -1);
          const next = snap(value + delta, min, max, step);
          if (next !== value) onCommit(next);
        }
      }}
    />
  );
}
