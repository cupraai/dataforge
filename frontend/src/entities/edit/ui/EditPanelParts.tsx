import { useId, useState, type ReactNode } from "react";
import {
  CROP_ASPECTS,
  cropPixelSize,
  cropWithPixelSide,
  type CropRect,
  type Size,
} from "@/shared/geometry/crop";
import {
  LONG_SIDE_PRESETS,
  MAX_SPEED,
  MIN_SCALE,
  MIN_SPEED,
  SCALE_DOWN_PRESETS,
  SPEED_STEP,
  clamp,
  defaultLongSidePreset,
  fittingLongSidePresets,
  isScalePreset,
  type SavedSizeMode,
  type SizeIntent,
} from "@/shared/geometry/editSpec";
import { MASK_MODES, MASK_STRENGTHS, type MaskDraft } from "@/entities/edit/mask";
import { megapixels, speed } from "@/entities/edit/sliderUnits";
import type { MaskRegionControls } from "@/entities/edit/useMaskRegions";
import {
  iconFlipHorizontal,
  iconFlipVertical,
  iconLoader2,
  iconPlus,
  iconRotateLeft,
  iconRotateRight,
  iconX,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { Button } from "@/shared/ui/Button";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { NumberField } from "@/shared/ui/NumberField";
import { SegmentedControl, type SegmentOption } from "@/shared/ui/SegmentedControl";
import { Slider } from "@/shared/ui/Slider";
import { ValueField } from "@/shared/ui/ValueField";
import type { ValueUnit } from "@/shared/lib/numberText";
import type { SizeFit } from "@/shared/types";

/** Shared controls for the 330px editor tool panels and footer readouts. */

const MP_GRID_OPTIONS: ReadonlyArray<SegmentOption<number>> = [
  { value: 8, label: "8" },
  { value: 16, label: "16" },
  { value: 32, label: "32" },
  { value: 64, label: "64" },
];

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
  fieldStep = step,
  origin,
  unit,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  /** A finer step for the value beside the slider, where the slider's own is a coarse one. */
  fieldStep?: number;
  origin?: number;
  unit: ValueUnit;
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
      <ValueField
        className="editor-slider__value"
        label={`${label} value`}
        min={min}
        max={max}
        step={fieldStep}
        nudge={step}
        unit={unit}
        value={value}
        disabled={disabled}
        onChange={(next) => onChange(next)}
      />
      <Slider
        id={id}
        size="sm"
        className="editor-slider__range"
        aria-label={label}
        aria-valuetext={unit.format(value)}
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
  sizeIntent: externalSizeIntent,
  outputWidth,
  outputHeight,
  disabled,
  onSelectAspect,
  onCrop,
  onScale,
  onLongSide,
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
  sizeIntent?: SizeIntent | null;
  outputWidth: number;
  outputHeight: number;
  disabled: boolean;
  onSelectAspect: (aspectId: string) => void;
  onCrop: (crop: CropRect) => void;
  onScale: (scale: number) => void;
  onLongSide?: (pixels: number) => void;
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
  const [localSizeIntent, setLocalSizeIntent] = useState<SizeIntent | null>(null);
  const shown = cropPixelSize(crop, source, quarterTurn, round);
  const croppedLongSide = Math.max(shown.width, shown.height);
  const minOutputWidth = shown.width > 0 ? Math.max(step, round(shown.width * MIN_SCALE)) : step;
  const minOutputHeight = shown.height > 0 ? Math.max(step, round(shown.height * MIN_SCALE)) : step;
  const maxOutputWidth = shown.width > 0 ? Math.max(step, shown.width) : 8192;
  const maxOutputHeight = shown.height > 0 ? Math.max(step, shown.height) : 8192;
  const minOutputLongSide = Math.max(minOutputWidth, minOutputHeight);

  const fittingLongPresets = fittingLongSidePresets(croppedLongSide, minOutputLongSide);
  const longSideDisabled = croppedLongSide > 0 && fittingLongPresets.length === 0;
  const longSide = Math.max(outputWidth, outputHeight);
  const isScaled = !fit && Math.abs(scale - 1) > 1e-6;
  const isFittingBucket = isScaled && fittingLongPresets.includes(longSide);

  const intent = externalSizeIntent !== undefined ? externalSizeIntent : localSizeIntent;
  const longSideActive =
    intent?.kind === "long" &&
    !fit &&
    !longSideDisabled &&
    (croppedLongSide <= intent.pixels
      ? Math.abs(scale - 1) < 1e-6
      : isScaled && longSide === intent.pixels);

  const derivedMode: SavedSizeMode = fit
    ? "mp"
    : !isScaled
      ? "keep"
      : isScalePreset(scale)
        ? "scale"
        : isFittingBucket
          ? "long"
          : "scale";

  const activeMode: SavedSizeMode = fit
    ? "mp"
    : longSideActive
      ? "long"
      : !isScaled
        ? "keep"
        : intent?.kind === "scale" && Math.abs(scale - intent.scale) < 1e-5
          ? "scale"
          : derivedMode;

  const setLocalIntent = (next: SizeIntent | null) => {
    if (externalSizeIntent === undefined) setLocalSizeIntent(next);
  };

  const setCropSide = (side: "width" | "height", pixels: number | null) => {
    if (pixels === null || pixels <= 0) return;
    const snapped = Math.max(step, Math.round(pixels / step) * step);
    onCrop(cropWithPixelSide(crop, source, side, snapped, quarterTurn, ratio));
  };

  const applyScale = (next: number) => {
    setLocalIntent(Math.abs(next - 1) < 1e-6 ? null : { kind: "scale", scale: next });
    onScale(next);
  };

  const applyLongSide = (pixels: number) => {
    setLocalIntent({ kind: "long", pixels });
    if (onLongSide) {
      onLongSide(pixels);
    } else if (shown.width >= shown.height) {
      onOutputWidth(pixels);
    } else {
      onOutputHeight(pixels);
    }
  };

  const handleSizeModeChange = (mode: SavedSizeMode) => {
    if (mode === "keep") {
      applyScale(1);
    } else if (mode === "scale") {
      applyScale(!fit && isScalePreset(scale) ? scale : 0.5);
    } else if (mode === "long") {
      const target = isFittingBucket ? longSide : defaultLongSidePreset(fittingLongPresets);
      if (target !== null) applyLongSide(target);
    } else if (mode === "mp") {
      setLocalIntent(null);
      onFit?.(fit ?? { megapixels: 1, multiple: 32, mode: "both" });
    }
  };

  const savedSizeOptions = (
    onFit ? SAVED_SIZE_OPTIONS : SAVED_SIZE_OPTIONS.filter((opt) => opt.value !== "mp")
  ).map((option) => {
    if (option.value !== "long" || !longSideDisabled) return option;
    const hint =
      !disabled && croppedLongSide <= LONG_SIDE_PRESETS[0]
        ? `Frame is already ${LONG_SIDE_PRESETS[0]} px or smaller`
        : !disabled
          ? "No preset fits this frame size"
          : undefined;
    return { ...option, disabled: true, hint };
  });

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
              icon={iconRotateLeft}
              label="Rotate left"
              tooltip="Rotate left"
              variant="ghost"
              disabled={disabled}
              onClick={orientationControls.onRotateLeft}
            />
            <IconButton
              icon={iconRotateRight}
              label="Rotate right"
              tooltip="Rotate right"
              variant="ghost"
              disabled={disabled}
              onClick={orientationControls.onRotateRight}
            />
            <IconButton
              icon={iconFlipHorizontal}
              label="Flip horizontal"
              tooltip="Flip horizontally"
              variant="ghost"
              pressed={orientationControls.mirrorHActive}
              disabled={disabled}
              onClick={orientationControls.onFlipH}
            />
            <IconButton
              icon={iconFlipVertical}
              label="Flip vertical"
              tooltip="Flip vertically"
              variant="ghost"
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
          className="editor-size-mode"
          stretch
          value={activeMode}
          options={savedSizeOptions}
          disabled={disabled}
          onChange={handleSizeModeChange}
        />
      </EditorField>

      {activeMode === "scale" && (
        <div className="editor-opts" role="group" aria-label="Scale">
          {SCALE_DOWN_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              className="editor-opts__btn"
              aria-pressed={!fit && Math.abs(scale - preset) < 1e-6}
              disabled={disabled}
              onClick={() => applyScale(preset)}
            >
              {Math.round(preset * 100)}%
            </button>
          ))}
        </div>
      )}

      {activeMode === "long" && (
        <div className="editor-opts editor-opts--five" role="group" aria-label="Long side">
          {LONG_SIDE_PRESETS.map((pixels) => {
            const fits = fittingLongPresets.includes(pixels);
            return (
              <button
                key={pixels}
                type="button"
                className="editor-opts__btn"
                aria-pressed={isScaled && longSide === pixels}
                disabled={disabled || !fits}
                onClick={() => applyLongSide(pixels)}
              >
                {pixels}
              </button>
            );
          })}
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
            unit={megapixels}
            disabled={disabled}
            onChange={(size) => onFit({ ...fit, megapixels: size })}
          />
          <EditorField label="Multiple of (px)">
            <SegmentedControl
              label="Multiple of"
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
            min={minOutputWidth}
            max={maxOutputWidth}
            step={step}
            value={outputWidth}
            disabled={disabled}
            onChange={(value) => {
              if (value === null || value <= 0 || value === outputWidth) return;
              const nextScale = shown.width > 0 ? clamp(value / shown.width, MIN_SCALE, 1) : 1;
              setLocalIntent(
                Math.abs(nextScale - 1) < 1e-6 ? null : { kind: "scale", scale: nextScale },
              );
              onOutputWidth(value);
            }}
          />
          <NumberField
            label="H"
            name="Output height"
            unit="px"
            min={minOutputHeight}
            max={maxOutputHeight}
            step={step}
            value={outputHeight}
            disabled={disabled}
            onChange={(value) => {
              if (value === null || value <= 0 || value === outputHeight) return;
              const nextScale = shown.height > 0 ? clamp(value / shown.height, MIN_SCALE, 1) : 1;
              setLocalIntent(
                Math.abs(nextScale - 1) < 1e-6 ? null : { kind: "scale", scale: nextScale },
              );
              onOutputHeight(value);
            }}
          />
        </div>
      </EditorField>
    </>
  );
}

/** The speed of the video and audio editors; its value takes finer steps than its slider. */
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
    <EditorSliderRow
      label="Speed"
      min={MIN_SPEED}
      max={MAX_SPEED}
      step={0.05}
      fieldStep={SPEED_STEP}
      origin={1}
      value={value}
      unit={speed}
      disabled={disabled}
      onChange={onChange}
    />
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
          disabled={disabled || masks.maskLimitReached}
          onClick={() => masks.addMask()}
        >
          Add region
        </Button>
        <Button
          variant="text"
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
      <Button onClick={render.onCancel}>Cancel</Button>
    </div>
  );
}
