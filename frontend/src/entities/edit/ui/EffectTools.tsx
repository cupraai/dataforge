import type { ColorSample } from "@/entities/edit/useColorSample";
import {
  EFFECT_PRESETS,
  RESTING_ADJUST,
  compileColorTransform,
  effectGradient,
} from "@/entities/edit/colorAdjust";
import { wholePercent } from "@/entities/edit/sliderUnits";
import type { StyleEffect } from "@/shared/types";
import { EditorSliderRow } from "./EditPanelParts";
import { GradedThumb, NEUTRAL_GRADIENT } from "./GradedThumb";

type EffectChoice = StyleEffect["preset"] | "none";

const CHOICES: ReadonlyArray<{ id: EffectChoice; label: string }> = [
  { id: "none", label: "None" },
  ...EFFECT_PRESETS.map(([preset, label]) => ({ id: preset, label })),
];

/** Compiled once: the grid draws every look again with each new sample. */
const LOOKS = CHOICES.map(({ id, label }) => ({
  id,
  label,
  transform:
    id === "none" ? null : compileColorTransform(RESTING_ADJUST, { preset: id, strength: 1 }),
  swatch: id === "none" ? NEUTRAL_GRADIENT : effectGradient(id),
}));

/** The looks as pictures of what they do, three to a row. */
export function LookGrid({
  effect,
  sample,
  disabled = false,
  onChange,
}: {
  effect: StyleEffect | null;
  sample?: ColorSample;
  disabled?: boolean;
  onChange: (effect: StyleEffect | null) => void;
}) {
  const active: EffectChoice = effect?.preset ?? "none";
  return (
    <div className="editor-looks" role="group" aria-label="Style">
      {LOOKS.map(({ id, label, transform, swatch }) => (
        <button
          key={id}
          type="button"
          className="editor-looks__item"
          aria-pressed={active === id}
          disabled={disabled}
          onClick={() =>
            onChange(id === "none" ? null : { preset: id, strength: effect?.strength ?? 1 })
          }
        >
          <GradedThumb sample={sample} transform={transform} swatch={swatch} />
          <span>{label}</span>
        </button>
      ))}
    </div>
  );
}

/** Look grid and strength slider of the Effects tool. */
export function EffectTools({
  effect,
  sample,
  disabled,
  onChange,
}: {
  effect: StyleEffect | null;
  sample?: ColorSample;
  disabled: boolean;
  onChange: (effect: StyleEffect | null) => void;
}) {
  const strength = Math.round((effect?.strength ?? 1) * 100);

  return (
    <>
      <LookGrid effect={effect} sample={sample} disabled={disabled} onChange={onChange} />

      <EditorSliderRow
        label="Strength"
        min={0}
        max={100}
        step={1}
        origin={100}
        value={strength}
        unit={wholePercent}
        disabled={disabled || !effect}
        onChange={(next) => effect && onChange({ ...effect, strength: next / 100 })}
      />
    </>
  );
}
