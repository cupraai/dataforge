import { useId, useState, type ReactNode } from "react";
import {
  CROP_ASPECTS,
  cropPixelSize,
  cropWithPixelSide,
  type CropRect,
  type Size,
} from "@/features/gallery/lib/crop";
import { SCALE_PRESETS } from "@/features/gallery/lib/editSpec";
import { MAX_SPEED, MIN_SPEED, SPEED_STEP } from "@/features/gallery/lib/videoEdit";
import { MASK_MODES, MASK_STRENGTHS, type MaskDraft } from "@/features/gallery/lib/mask";
import type { MaskRegionControls } from "@/features/gallery/hooks/useMaskRegions";
import {
  iconFlipHorizontal,
  iconFlipVertical,
  iconLoader2,
  iconPlus,
  iconRotateCcw,
  iconRotateCw,
  iconX,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { Button } from "@/shared/ui/Button";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { NumberField } from "@/shared/ui/NumberField";
import { SegmentedControl, type SegmentOption } from "@/shared/ui/SegmentedControl";
import { Slider } from "@/shared/ui/Slider";
import type { SizeFit } from "@/shared/types";

/** Shared controls for the 330px editor tool panels and footer readouts. */

const BUCKET_SIZE_PRESETS = [512, 768, 1024, 1280, 1536] as const;
const SCALE_OPTIONS = SCALE_PRESETS.filter((value) => value < 1);
const MP_GRID_OPTIONS: ReadonlyArray<SegmentOption<number>> = [
  { value: 8, label: "8" },
  { value: 16, label: "16" },
  { value: 32, label: "32" },
  { value: 64, label: "64" },
];

type SavedSizeMode = "keep" | "scale" | "long" | "mp";

const SAVED_SIZE_OPTIONS: ReadonlyArray<SegmentOption<SavedSizeMode>> = [
  { value: "keep", label: "Keep" },
  { value: "scale", label: "Scale" },
  { value: "long", label: "Long side" },
  { value: "mp", label: "MP", hint: "Megapixels" },
];

const MASK_MODE_OPTIONS: ReadonlyArray<SegmentOption<MaskDraft["mode"]>> = MASK_MODES.map(
  (mode) => ({
    value: mode.id,
    label: mode.id === "blackout" ? "Black" : mode.label,
  }),
);

const MASK_STRENGTH_OPTIONS: ReadonlyArray<SegmentOption<number>> = MASK_STRENGTHS.map((entry) => ({
  value: entry.value,
  label: entry.label,
}));

/** Aspect ratio order matching the 3-column grid in the design system. */
const ASPECT_ORDER = ["original", "free", "1:1", "4:3", "3:2", "16:9", "3:4", "2:3", "9:16"];
const ORDERED_ASPECTS = ASPECT_ORDER.map((id) =>
  CROP_ASPECTS.find((entry) => entry.id === id)!,
).filter(Boolean);

/** Section block inside the 330px right tool panel: label above, control(s) below. */
export function EditorField({
  label,
  hint,
  htmlFor,
  children,
}: {
  label: string;
  hint?: ReactNode;
  htmlFor?: string;
  children: ReactNode;
}) {
  const autoId = useId();
  return (
    <div className="editor-field">
      <div className="editor-field__head">
        {htmlFor ? (
          <label className="editor-field__label" htmlFor={htmlFor}>
            {label}
          </label>
        ) : (
          <span id={autoId} className="editor-field__label">
            {label}
          </span>
        )}
      </div>
      {children}
      {hint && <p className="editor-field__hint">{hint}</p>}
    </div>
  );
}

/** Stacked slider row used for single-value parameters (Strength, Speed, Volume, Fades, EQ...). */
export function EditorSliderRow({
  label,
  value,
  min,
  max,
  step = 1,
  origin,
  display,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  origin?: number;
  display: string;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  const id = useId();
  const rest = origin ?? min;
  const changed = Math.abs(value - rest) > 1e-9;

  return (
    <div className={classNames("editor-slider", changed && "editor-slider--set")}>
      <label className="editor-slider__label" htmlFor={id}>
        {label}
      </label>
      <output className="editor-slider__value" htmlFor={id}>
        {display}
      </output>
      <Slider
        id={id}
        size="sm"
        className="editor-slider__range"
        aria-label={label}
        aria-valuetext={display}
        min={min}
        max={max}
        step={step}
        origin={origin}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.currentTarget.value))}
      />
    </div>
  );
}

/** Compact output measurement in the 54px footer: struck-through old value when changed. */
export function OutputSummary({ from, to, detail }: { from: string; to: string; detail?: string }) {
  const changed = from !== to;
  return (
    <span className="editor__out-group">
      {changed && <del className="editor__out-old">{from}</del>}
      <span className={classNames("editor__out-val", changed && "editor__out-val--changed")}>
        {to}
      </span>
      {detail && <span className="editor__out-meta">{detail}</span>}
    </span>
  );
}

/** Plain status text where the readouts go while media loads. */
export function OutputNote({ children }: { children: ReactNode }) {
  return <span className="editor__out-note">{children}</span>;
}

/**
 * Aspect 3-column grid, exact W/H crop pixels, optional Rotate & flip row (images), and
 * Saved size (Keep / Scale / Long side / MP) + Output W/H pixels.
 */
export function CropAndSizeTools({
  aspectId,
  crop,
  source,
  ratio,
  quarterTurn = false,
  step = 1,
  round = Math.round,
  scale,
  fit,
  outputWidth,
  outputHeight,
  disabled,
  onSelectAspect,
  onCrop,
  onScale,
  onFit,
  onOutputWidth,
  onOutputHeight,
  orientationControls,
}: {
  aspectId: string;
  crop: CropRect;
  source: Size;
  ratio: number | null;
  quarterTurn?: boolean;
  step?: number;
  round?: (value: number) => number;
  scale: number;
  fit: SizeFit | null;
  outputWidth: number;
  outputHeight: number;
  disabled: boolean;
  onSelectAspect: (aspectId: string) => void;
  onCrop: (crop: CropRect) => void;
  onScale: (scale: number) => void;
  onFit?: (fit: SizeFit | null) => void;
  onOutputWidth: (width: number) => void;
  onOutputHeight: (height: number) => void;
  orientationControls?: {
    mirrorHActive: boolean;
    mirrorVActive: boolean;
    onRotateLeft: () => void;
    onRotateRight: () => void;
    onFlipH: () => void;
    onFlipV: () => void;
  };
}) {
  const [sizeTab, setSizeTab] = useState<SavedSizeMode | null>(null);
  const shown = cropPixelSize(crop, source, quarterTurn, round);
  const longSide = Math.max(outputWidth, outputHeight);
  const isBucket =
    !fit &&
    Math.abs(scale - 1) > 1e-6 &&
    BUCKET_SIZE_PRESETS.includes(longSide as (typeof BUCKET_SIZE_PRESETS)[number]);
  const derivedMode: SavedSizeMode = fit
    ? "mp"
    : Math.abs(scale - 1) < 1e-6
      ? "keep"
      : isBucket
        ? "long"
        : "scale";
  const activeMode = sizeTab === "long" && !fit && scale < 1 ? "long" : derivedMode;

  const setCropSide = (side: "width" | "height", pixels: number | null) => {
    if (pixels === null || pixels <= 0) return;
    const snapped = Math.max(step, Math.round(pixels / step) * step);
    onCrop(cropWithPixelSide(crop, source, side, snapped, quarterTurn, ratio));
  };

  const handleSizeModeChange = (mode: SavedSizeMode) => {
    setSizeTab(mode);
    if (mode === "keep") {
      onScale(1);
    } else if (mode === "scale") {
      onScale(0.5);
    } else if (mode === "long") {
      if (outputWidth >= outputHeight) onOutputWidth(1024);
      else onOutputHeight(1024);
    } else if (mode === "mp") {
      onFit?.(fit ?? { megapixels: 1, multiple: 32, mode: "both" });
    }
  };

  return (
    <>
      <EditorField label="Aspect">
        <div className="editor-opts" role="group" aria-label="Aspect">
          {ORDERED_ASPECTS.map((aspect) => {
            const numeric = typeof aspect.ratio === "number" ? aspect.ratio : null;
            const iconStyle =
              numeric !== null
                ? {
                    width: numeric >= 1 ? "14px" : `${Math.round(14 * numeric)}px`,
                    height: numeric >= 1 ? `${Math.round(14 / numeric)}px` : "14px",
                  }
                : undefined;
            return (
              <button
                key={aspect.id}
                type="button"
                className="editor-opts__btn"
                aria-pressed={aspectId === aspect.id}
                disabled={disabled}
                onClick={() => onSelectAspect(aspect.id)}
              >
                {iconStyle && (
                  <span className="editor-opts__shape" style={iconStyle} aria-hidden="true" />
                )}
                {aspect.label}
              </button>
            );
          })}
        </div>
      </EditorField>

      <EditorField label="Crop">
        <div className="editor-cols" role="group" aria-label="Crop">
          <NumberField
            label="W"
            name="Crop width"
            unit="px"
            size="sm"
            min={step}
            max={Math.max(step, quarterTurn ? source.height : source.width)}
            step={step}
            value={shown.width}
            disabled={disabled}
            onChange={(value) => setCropSide("width", value)}
          />
          <NumberField
            label="H"
            name="Crop height"
            unit="px"
            size="sm"
            min={step}
            max={Math.max(step, quarterTurn ? source.width : source.height)}
            step={step}
            value={shown.height}
            disabled={disabled}
            onChange={(value) => setCropSide("height", value)}
          />
        </div>
      </EditorField>

      {orientationControls && (
        <div className="editor-linerow">
          <span className="editor-field__label">Rotate and flip</span>
          <div className="editor-turns" role="group" aria-label="Rotate and flip">
            <IconButton
              icon={iconRotateCcw}
              label="Rotate left"
              tooltip="Rotate left"
              variant="ghost"
              size="sm"
              disabled={disabled}
              onClick={orientationControls.onRotateLeft}
            />
            <IconButton
              icon={iconRotateCw}
              label="Rotate right"
              tooltip="Rotate right"
              variant="ghost"
              size="sm"
              disabled={disabled}
              onClick={orientationControls.onRotateRight}
            />
            <IconButton
              icon={iconFlipHorizontal}
              label="Flip horizontal"
              tooltip="Flip horizontally"
              variant="ghost"
              size="sm"
              pressed={orientationControls.mirrorHActive}
              disabled={disabled}
              onClick={orientationControls.onFlipH}
            />
            <IconButton
              icon={iconFlipVertical}
              label="Flip vertical"
              tooltip="Flip vertically"
              variant="ghost"
              size="sm"
              pressed={orientationControls.mirrorVActive}
              disabled={disabled}
              onClick={orientationControls.onFlipV}
            />
          </div>
        </div>
      )}

      <hr className="editor__rule" />

      <EditorField label="Saved size">
        <SegmentedControl
          label="Saved size"
          size="sm"
          stretch
          value={activeMode}
          options={
            onFit ? SAVED_SIZE_OPTIONS : SAVED_SIZE_OPTIONS.filter((opt) => opt.value !== "mp")
          }
          disabled={disabled}
          onChange={handleSizeModeChange}
        />
      </EditorField>

      {activeMode === "scale" && (
        <div className="editor-opts" role="group" aria-label="Scale">
          {SCALE_OPTIONS.map((preset) => (
            <button
              key={preset}
              type="button"
              className="editor-opts__btn"
              aria-pressed={!fit && Math.abs(scale - preset) < 1e-6}
              disabled={disabled}
              onClick={() => onScale(preset)}
            >
              {Math.round(preset * 100)}%
            </button>
          ))}
        </div>
      )}

      {activeMode === "long" && (
        <div className="editor-opts editor-opts--five" role="group" aria-label="Long side">
          {BUCKET_SIZE_PRESETS.map((pixels) => (
            <button
              key={pixels}
              type="button"
              className="editor-opts__btn"
              aria-pressed={!fit && longSide === pixels}
              disabled={disabled}
              onClick={() => {
                setSizeTab("long");
                if (outputWidth >= outputHeight) onOutputWidth(pixels);
                else onOutputHeight(pixels);
              }}
            >
              {pixels}
            </button>
          ))}
        </div>
      )}

      {activeMode === "mp" && fit && onFit && (
        <>
          <EditorSliderRow
            label="Megapixels"
            min={0.25}
            max={4}
            step={0.05}
            origin={1}
            value={fit.megapixels}
            display={`${fit.megapixels.toFixed(2)} MP`}
            disabled={disabled}
            onChange={(megapixels) => onFit({ ...fit, megapixels })}
          />
          <EditorField label="Multiple of (px)">
            <SegmentedControl
              label="Multiple of"
              size="sm"
              stretch
              value={fit.multiple}
              options={MP_GRID_OPTIONS}
              disabled={disabled}
              onChange={(multiple) => onFit({ ...fit, multiple })}
            />
          </EditorField>
        </>
      )}

      <EditorField label="Output">
        <div className="editor-cols" role="group" aria-label="Output">
          <NumberField
            label="W"
            name="Output width"
            unit="px"
            size="sm"
            min={step}
            max={8192}
            step={step}
            value={outputWidth}
            disabled={disabled}
            onChange={(value) => value !== null && value > 0 && onOutputWidth(value)}
          />
          <NumberField
            label="H"
            name="Output height"
            unit="px"
            size="sm"
            min={step}
            max={8192}
            step={step}
            value={outputHeight}
            disabled={disabled}
            onChange={(value) => value !== null && value > 0 && onOutputHeight(value)}
          />
        </div>
      </EditorField>
    </>
  );
}

/** Speed slider + exact typed NumberField shared by Video and Audio editors. */
export function SpeedControls({
  value,
  disabled,
  onChange,
}: {
  value: number;
  disabled: boolean;
  onChange: (speed: number) => void;
}) {
  return (
    <div className="editor-speed">
      <EditorSliderRow
        label="Speed"
        min={MIN_SPEED}
        max={MAX_SPEED}
        step={0.05}
        origin={1}
        value={value}
        display={`${value.toFixed(2)}×`}
        disabled={disabled}
        onChange={onChange}
      />
      <NumberField
        label="Rate"
        name="Exact speed"
        unit="×"
        size="sm"
        min={MIN_SPEED}
        max={MAX_SPEED}
        step={SPEED_STEP}
        digits={2}
        value={value}
        disabled={disabled}
        onChange={(next) => next !== null && onChange(next)}
      />
    </div>
  );
}

/** Masks panel: hint, Add region / Clear buttons, and one card per mask region. */
export function MaskTools({
  masks,
  regions,
  disabled,
}: {
  masks: MaskRegionControls;
  regions: readonly MaskDraft[];
  disabled: boolean;
}) {
  const updateMode = (maskId: string, mode: MaskDraft["mode"]) => {
    if (masks.setMaskModeFor) {
      masks.setMaskModeFor(maskId, mode);
    } else {
      masks.selectMask(maskId);
      masks.setMaskMode(mode);
    }
  };

  const updateStrength = (maskId: string, strength: number) => {
    if (masks.setMaskStrengthFor) {
      masks.setMaskStrengthFor(maskId, strength);
    } else {
      masks.selectMask(maskId);
      masks.setMaskStrength(strength);
    }
  };

  return (
    <>
      <p className="editor-hint">Drag on the picture to add a region.</p>
      <div className="editor-row">
        <Button
          icon={iconPlus}
          size="sm"
          disabled={disabled || masks.maskLimitReached}
          onClick={() => masks.addMask()}
        >
          Add region
        </Button>
        <Button
          variant="text"
          size="sm"
          disabled={disabled || regions.length === 0}
          onClick={masks.clearMasks}
        >
          Clear
        </Button>
      </div>

      {regions.length > 0 && (
        <div className="editor-mask-list">
          {regions.map((region, index) => {
            const selected = masks.selectedMaskId === region.id;
            return (
              <div
                key={region.id}
                className={classNames("editor-mask-row", selected && "editor-mask-row--selected")}
                onPointerDown={() => masks.selectMask(region.id)}
              >
                <SegmentedControl
                  label={`Mask ${index + 1} style`}
                  size="sm"
                  stretch
                  value={region.mode}
                  options={MASK_MODE_OPTIONS}
                  disabled={disabled}
                  onChange={(mode) => updateMode(region.id, mode)}
                />
                <IconButton
                  icon={iconX}
                  label={`Remove mask ${index + 1}`}
                  variant="ghost"
                  size="xs"
                  disabled={disabled}
                  onClick={() => masks.removeMask(region.id)}
                />
                {region.mode !== "blackout" && (
                  <div className="editor-mask-row__strength">
                    <SegmentedControl
                      label={`Mask ${index + 1} strength`}
                      size="sm"
                      stretch
                      value={region.strength}
                      options={MASK_STRENGTH_OPTIONS}
                      disabled={disabled}
                      onChange={(strength) => updateStrength(region.id, strength)}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

interface RenderProgress {
  /** 0 to 1, or null until the render first reports. */
  progress: number | null;
  onCancel: () => void;
}

/** Stands in for the footer actions while Apply runs: progress and Cancel, or a saving spinner. */
export function ApplyProgress({ label, render }: { label: string; render?: RenderProgress }) {
  if (!render) {
    return (
      <div className="editor__actions">
        <span className="editor__rendering" role="status">
          <Icon icon={iconLoader2} spin />
          {label}
        </span>
      </div>
    );
  }
  const percent = render.progress === null ? null : Math.round(render.progress * 100);
  return (
    <div className="editor__actions">
      <span
        className="editor__rendering"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent ?? undefined}
      >
        <Icon icon={iconLoader2} spin />
        {percent === null ? label : `${percent}%`}
      </span>
      <Button onClick={render.onCancel} size="sm">
        Cancel
      </Button>
    </div>
  );
}
