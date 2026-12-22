import { useId, useMemo } from "react";
import {
  adjustRange,
  compileColorTransform,
  formatAdjustValue,
  isAdjustIdentity,
  type AdjustTool,
} from "@/features/gallery/lib/colorAdjust";
import type { ColorAdjustControls } from "@/features/gallery/hooks/useColorAdjust";
import { iconLoader2, iconWandSparkles } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import type { StyleEffect } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { ColorGraph } from "@/shared/ui/ColorGraph";
import { Slider } from "@/shared/ui/Slider";
import { EditorSliderRow } from "./EditPanelParts";

interface ToolEntry {
  id: AdjustTool;
  label: string;
}

const GROUPS: ReadonlyArray<{ label: string; tools: readonly ToolEntry[] }> = [
  {
    label: "Light",
    tools: [
      { id: "exposure", label: "Exposure" },
      { id: "brilliance", label: "Brilliance" },
      { id: "highlights", label: "Highlights" },
      { id: "shadows", label: "Shadows" },
      { id: "contrast", label: "Contrast" },
      { id: "brightness", label: "Brightness" },
      { id: "black_point", label: "Black point" },
      { id: "white_point", label: "White point" },
    ],
  },
  {
    label: "Color",
    tools: [
      { id: "saturation", label: "Saturation" },
      { id: "vibrance", label: "Vibrance" },
      { id: "warmth", label: "Warmth" },
      { id: "tint", label: "Tint" },
      { id: "hue", label: "Hue" },
    ],
  },
  {
    label: "Detail",
    tools: [
      { id: "definition", label: "Definition" },
      { id: "noise_reduction", label: "Noise reduction" },
    ],
  },
];

interface AdjustToolsProps {
  controls: ColorAdjustControls;
  /** Active style preset so the ColorGraph reflects the real combined preview look. */
  effect?: StyleEffect | null;
  /** Downsampled RGBA pixels of the source picture or current video frame. */
  samplePixels?: Uint8ClampedArray | null;
  disabled: boolean;
}

function ToneSliderRow({
  tool,
  value,
  disabled,
  onChange,
}: {
  tool: ToolEntry;
  value: number;
  disabled: boolean;
  onChange: (next: number) => void;
}) {
  const id = useId();
  const range = adjustRange(tool.id);
  const changed = Math.abs(value) > 1e-9;
  const formatted = changed ? formatAdjustValue(tool.id, value) : "0";

  return (
    <div className={classNames("adjust-tools__row", changed && "adjust-tools__row--set")}>
      <label
        htmlFor={id}
        className="adjust-tools__label"
        onDoubleClick={() => !disabled && onChange(0)}
      >
        {tool.label}
      </label>
      <Slider
        id={id}
        size="sm"
        className="adjust-tools__slider"
        aria-label={tool.label}
        aria-valuetext={formatted}
        min={range.min}
        max={range.max}
        step={range.step}
        origin={0}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.currentTarget.value))}
      />
      <output htmlFor={id} className="adjust-tools__value">
        {formatted}
      </output>
    </div>
  );
}

/** Color panel: Auto / Reset all, live ColorGraph, and Light / Color / Detail slider rows. */
export function AdjustTools({
  controls,
  effect = null,
  samplePixels = null,
  disabled,
}: AdjustToolsProps) {
  const autoOn = controls.auto !== null;
  const hasAnyValue = !isAdjustIdentity(controls.values) || autoOn || controls.autoPending;

  const transform = useMemo(
    () => compileColorTransform(controls.values, effect),
    [controls.values, effect],
  );

  const handleAutoClick = () => {
    if (controls.autoPending) return;
    if (autoOn) controls.deactivateAuto();
    else controls.activateAuto();
  };

  return (
    <div className="adjust-tools">
      <div className="adjust-tools__top">
        <Button
          size="sm"
          icon={controls.autoPending ? iconLoader2 : iconWandSparkles}
          busy={controls.autoPending}
          pressed={autoOn}
          disabled={disabled}
          onClick={handleAutoClick}
        >
          {controls.autoPending ? "Auto..." : "Auto"}
        </Button>
        <Button
          variant="text"
          size="sm"
          disabled={disabled || !hasAnyValue}
          onClick={controls.reset}
        >
          Reset all
        </Button>
      </div>

      {autoOn && controls.auto && (
        <EditorSliderRow
          label="Auto amount"
          min={0}
          max={100}
          step={1}
          origin={0}
          value={Math.round(controls.auto.amount * 100)}
          display={`${Math.round(controls.auto.amount * 100)}%`}
          disabled={disabled}
          onChange={(percent) => controls.setAutoAmount(percent / 100)}
        />
      )}

      <ColorGraph pixels={samplePixels} transform={transform} />

      {!controls.previewAvailable && (
        <p className="editor-hint">Live color preview is unavailable in this browser.</p>
      )}

      {GROUPS.map((group) => (
        <section key={group.label} className="adjust-tools__section">
          <h3 className="adjust-tools__section-title">{group.label}</h3>
          {group.tools.map((tool) => (
            <ToneSliderRow
              key={tool.id}
              tool={tool}
              value={controls.values[tool.id]}
              disabled={disabled}
              onChange={(next) => controls.set(tool.id, next)}
            />
          ))}
        </section>
      ))}
    </div>
  );
}
