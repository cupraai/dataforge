import { useEffect, useRef } from "react";
import type { ColorSample } from "@/features/gallery/hooks/useColorSample";
import {
  EFFECT_PRESETS,
  RESTING_ADJUST,
  compileColorTransform,
  effectGradient,
} from "@/features/gallery/lib/colorAdjust";
import type { StyleEffect } from "@/shared/types";
import { EditorSliderRow } from "./EditPanelParts";

type EffectChoice = StyleEffect["preset"] | "none";

const CHOICES: ReadonlyArray<{ id: EffectChoice; label: string }> = [
  { id: "none", label: "None" },
  ...EFFECT_PRESETS.map(([preset, label]) => ({ id: preset, label })),
];

const NEUTRAL_SWATCH =
  "linear-gradient(90deg, rgb(51 61 77), rgb(140 107 87), rgb(173 138 107), rgb(128 158 189))";

/** Draws a real graded thumbnail using the exact Oklab/LUT look transform when pixels exist. */
function LookThumb({ choice, sample }: { choice: EffectChoice; sample?: ColorSample }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pixels = sample?.pixels ?? null;
  const width = sample?.width ?? 0;
  const height = sample?.height ?? 0;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !pixels || width <= 0 || height <= 0) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    canvas.width = width;
    canvas.height = height;
    const image = ctx.createImageData(width, height);
    const dst = image.data;

    if (choice === "none") {
      dst.set(pixels);
    } else {
      const transform = compileColorTransform(RESTING_ADJUST, { preset: choice, strength: 1 });
      const out: [number, number, number] = [0, 0, 0];
      for (let i = 0; i < pixels.length; i += 4) {
        transform(pixels[i] / 255, pixels[i + 1] / 255, pixels[i + 2] / 255, out);
        dst[i] = Math.round(out[0] * 255);
        dst[i + 1] = Math.round(out[1] * 255);
        dst[i + 2] = Math.round(out[2] * 255);
        dst[i + 3] = pixels[i + 3];
      }
    }
    ctx.putImageData(image, 0, 0);
  }, [choice, height, pixels, width]);

  if (pixels && width > 0 && height > 0) {
    return (
      <span className="editor-looks__thumb">
        <canvas ref={canvasRef} className="editor-looks__canvas" aria-hidden="true" />
      </span>
    );
  }

  const background = choice === "none" ? NEUTRAL_SWATCH : effectGradient(choice);
  return (
    <span className="editor-looks__thumb">
      <span className="editor-looks__swatch" style={{ background }} aria-hidden="true" />
    </span>
  );
}

/** 3-column visual look grid + Strength slider matching the design system Effects tool. */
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
  const active: EffectChoice = effect?.preset ?? "none";
  const strength = Math.round((effect?.strength ?? 1) * 100);

  return (
    <>
      <div className="editor-looks" role="group" aria-label="Style">
        {CHOICES.map(({ id, label }) => (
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
            <LookThumb choice={id} sample={sample} />
            <span>{label}</span>
          </button>
        ))}
      </div>

      <EditorSliderRow
        label="Strength"
        min={0}
        max={100}
        step={1}
        origin={100}
        value={strength}
        display={`${strength}%`}
        disabled={disabled || !effect}
        onChange={(next) => effect && onChange({ ...effect, strength: next / 100 })}
      />
    </>
  );
}
