import { Button } from "@/shared/ui/Button";
import { useId, type ReactNode } from "react";
import type { TabListState } from "@/shared/hooks/useTabList";
import { TabList } from "@/shared/ui/TabList";
import {
  CROP_ASPECTS,
  cropPixelSize,
  cropWithPixelSide,
  type CropRect,
  type Size,
} from "@/features/gallery/lib/crop";
import { SCALE_PRESETS, formatScale } from "@/features/gallery/lib/editSpec";
import { MAX_SPEED, MIN_SPEED, SPEED_STEP } from "@/features/gallery/lib/videoEdit";
import { ValueField } from "@/features/videoEditor/components/InspectorParts";
import { speed as speedUnit } from "@/features/videoEditor/lib/sliderUnits";
import { MASK_MODES, MASK_STRENGTHS } from "@/features/gallery/lib/mask";
import type { MaskRegionControls } from "@/features/gallery/hooks/useMaskRegions";
import {
  iconArrowRight,
  iconLoader2,
  iconPlus,
  iconTrash2,
  iconUndo2,
  type AppIcon,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import type { ShortcutDefinition } from "@/shared/lib/shortcuts";
import { SegmentedControl, type SegmentOption } from "@/shared/ui/SegmentedControl";
import { Select } from "@/shared/ui/Select";
import { Icon } from "@/shared/ui/Icon";
import { Tooltip } from "@/shared/ui/Tooltip";
import { formatSizeFit } from "@/shared/lib/sizeFit";
import type { SizeFit } from "@/shared/types";
import { SizeNumberField } from "./SizeNumberField";
import type { ToolHintEntry } from "@/features/gallery/lib/toolHints";
import { StageHint } from "./StageHint";

/** Pieces the image and video edit panels share; both render inside `.edit-panel`. */

export interface EditTool<T extends string> {
  id: T;
  label: string;
  icon: AppIcon;
}

export function ToolTabs<T extends string>({
  tabs,
  tools,
  modified,
  disabled,
}: {
  /** From `useTabList`; the panel's body takes `tabs.panelProps(activeTool)`. */
  tabs: TabListState<T>;
  tools: ReadonlyArray<EditTool<T>>;
  modified: Record<T, boolean>;
  disabled: boolean;
}) {
  return (
    <TabList
      tabs={tabs}
      label="Editing tool"
      item={(id) => {
        const tool = tools.find((entry) => entry.id === id)!;
        return { label: tool.label, icon: tool.icon, mark: modified[id] ? "changed" : undefined };
      }}
      disabled={disabled}
    />
  );
}

/** One change the edit makes, as a chip after the readouts. */
export function OutputPart({ icon, children }: { icon: AppIcon; children: ReactNode }) {
  return (
    <span className="edit-panel__output-part">
      <Icon icon={icon} className="edit-panel__output-icon" />
      {children}
    </span>
  );
}

/** Plain text where the readouts go, such as while the media loads. */
export function OutputNote({ children }: { children: ReactNode }) {
  return <span>{children}</span>;
}

/**
 * One measurement of what Apply writes, as a pill: its tool's icon, then the value, led by the
 * original and an arrow only when the edit changes it, so an untouched file reads at a glance.
 */
export function OutputChange({
  icon,
  label,
  from,
  to,
  detail,
}: {
  icon: AppIcon;
  /** Read out in place of the icon. */
  label: string;
  from: string;
  to: string;
  /** After a rule, such as the megapixels of a size. */
  detail?: string;
}) {
  const changed = from !== to;
  return (
    <span
      className={classNames(
        "edit-panel__output-readout",
        changed && "edit-panel__output-readout--changed",
      )}
    >
      <Icon icon={icon} className="edit-panel__output-icon" />
      <span className="edit-panel__output-label">{label}</span>
      {changed && (
        <>
          <span className="edit-panel__output-from">{from}</span>
          <Icon icon={iconArrowRight} className="edit-panel__output-arrow" />
          <span className="edit-panel__output-label"> to </span>
        </>
      )}
      <strong className="edit-panel__output-value">{to}</strong>
      {detail && <span className="edit-panel__output-detail">{detail}</span>}
    </span>
  );
}

/** A visible caption over what it names; `children` gets the caption's id. */
function ToolCaption({
  label,
  grow,
  children,
}: {
  label: string;
  grow?: boolean;
  children: (labelId: string) => ReactNode;
}) {
  const labelId = useId();
  return (
    <div className={classNames("edit-panel__group", grow && "edit-panel__group--grow")}>
      <span id={labelId} className="edit-panel__group-label">
        {label}
      </span>
      {children(labelId)}
    </div>
  );
}

/** A captioned control cluster; `grow` takes the row's spare width. */
export function ToolGroup({
  label,
  className,
  grow,
  children,
}: {
  label: string;
  className: string;
  grow?: boolean;
  children: ReactNode;
}) {
  return (
    <ToolCaption label={label} grow={grow}>
      {(labelId) => (
        <div className={className} role="group" aria-labelledby={labelId}>
          {children}
        </div>
      )}
    </ToolCaption>
  );
}

/** One choice of a few under its caption: the editor's segmented radios. */
export function ToolChoices<T extends string | number>({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: T | null;
  options: readonly SegmentOption<T>[];
  disabled: boolean;
  onChange: (value: T) => void;
}) {
  return (
    <ToolCaption label={label}>
      {(labelId) => (
        <SegmentedControl
          labelledBy={labelId}
          size="sm"
          className="edit-panel__choices"
          value={value}
          options={options}
          disabled={disabled}
          onChange={onChange}
        />
      )}
    </ToolCaption>
  );
}

/** Buttons on the segmented track that are not one choice: toggles that combine, or actions. */
export function ToolPresets({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ToolGroup label={label} className="segmented segmented--sm">
      {children}
    </ToolGroup>
  );
}

/** How the open tool is used, over the media under the tool's own icon. */
export function ToolHint<T extends string>({
  tools,
  activeTool,
  hint,
}: {
  tools: ReadonlyArray<EditTool<T>>;
  activeTool: T;
  hint: ToolHintEntry | undefined;
}) {
  const tool = tools.find((entry) => entry.id === activeTool);
  if (!hint || !tool) return null;
  return <StageHint icon={tool.icon} message={hint.message} gestures={hint.gestures} />;
}

export function PresetButton({
  active,
  disabled,
  onClick,
  shortcut,
  children,
}: {
  active?: boolean;
  disabled: boolean;
  onClick: () => void;
  /** Shown in a tooltip and announced; the caller binds the key itself. */
  shortcut?: { definition: ShortcutDefinition; label: string };
  children: ReactNode;
}) {
  const button = (
    <button
      type="button"
      className="segmented__option edit-panel__preset"
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
  if (!shortcut) return button;
  return (
    <Tooltip content={shortcut.label} shortcut={shortcut.definition}>
      {button}
    </Tooltip>
  );
}

/** One option per value, chosen while it is the current one; any other value chooses none. */
export function PresetChoices({
  label,
  values,
  current,
  format,
  disabled,
  onSelect,
}: {
  label: string;
  values: readonly number[];
  current: number | null;
  format: (value: number) => string;
  disabled: boolean;
  onSelect: (value: number) => void;
}) {
  return (
    <ToolChoices
      label={label}
      value={current}
      options={values.map((value) => ({ value, label: format(value) }))}
      disabled={disabled}
      onChange={onSelect}
    />
  );
}

/** Exact W and H in pixels; typing commits on blur or Enter where `commitOnBlur`. */
function PixelFields({
  label,
  width,
  height,
  step,
  disabled,
  commitOnBlur = false,
  onWidth,
  onHeight,
}: {
  label: string;
  width: number;
  height: number;
  step: number;
  disabled: boolean;
  commitOnBlur?: boolean;
  onWidth: (width: number) => void;
  onHeight: (height: number) => void;
}) {
  return (
    <ToolGroup label={label} className="edit-panel__fields">
      <SizeNumberField
        label="W"
        className="edit-panel__field"
        value={width}
        min={step}
        step={step}
        disabled={disabled}
        commitOnBlur={commitOnBlur}
        onCommit={onWidth}
      />
      <SizeNumberField
        label="H"
        className="edit-panel__field"
        value={height}
        min={step}
        step={step}
        disabled={disabled}
        commitOnBlur={commitOnBlur}
        onCommit={onHeight}
      />
      <span className="edit-panel__unit" aria-hidden="true">
        px
      </span>
    </ToolGroup>
  );
}

/**
 * The aspect dropdown and the crop's exact sides in source pixels as shown. A locked `ratio`
 * carries the other side along, as a drag does. Video passes step 2 and `evenTrunc`.
 */
export function AspectTools({
  aspectId,
  crop,
  source,
  ratio,
  quarterTurn = false,
  step = 1,
  round = Math.round,
  disabled,
  onSelect,
  onCrop,
}: {
  aspectId: string;
  crop: CropRect;
  source: Size;
  ratio: number | null;
  quarterTurn?: boolean;
  step?: number;
  round?: (value: number) => number;
  disabled: boolean;
  onSelect: (aspectId: string) => void;
  onCrop: (crop: CropRect) => void;
}) {
  const shown = cropPixelSize(crop, source, quarterTurn, round);
  const setSide = (side: "width" | "height", pixels: number) =>
    onCrop(
      cropWithPixelSide(crop, source, side, Math.round(pixels / step) * step, quarterTurn, ratio),
    );
  return (
    <>
      <ToolCaption label="Aspect">
        {(labelId) => (
          <Select
            size="sm"
            aria-labelledby={labelId}
            className="edit-panel__select"
            value={aspectId}
            disabled={disabled}
            onChange={(event) => onSelect(event.target.value)}
          >
            {CROP_ASPECTS.map((aspect) => (
              <option key={aspect.id} value={aspect.id}>
                {aspect.label}
              </option>
            ))}
          </Select>
        )}
      </ToolCaption>
      <PixelFields
        label="Crop"
        width={shown.width}
        height={shown.height}
        step={step}
        disabled={disabled}
        commitOnBlur
        onWidth={(width) => setSide("width", width)}
        onHeight={(height) => setSide("height", height)}
      />
    </>
  );
}

/** Any playback rate the preview can play, typed as in the video editor. */
export function SpeedField({
  label,
  value,
  disabled,
  onCommit,
}: {
  /** The caption over the field; the field itself is named "Speed". */
  label: string;
  value: number;
  disabled: boolean;
  onCommit: (speed: number) => void;
}) {
  return (
    <ToolGroup label={label} className="edit-panel__fields">
      <ValueField
        label="Speed"
        className="edit-panel__value-field"
        value={value}
        min={MIN_SPEED}
        max={MAX_SPEED}
        step={SPEED_STEP}
        unit={speedUnit}
        disabled={disabled}
        onCommit={onCommit}
      />
    </ToolGroup>
  );
}

/** Standard training bucket resolutions for the longer output side. */
const BUCKET_SIZE_PRESETS = [512, 768, 1024, 1280, 1536] as const;

/** Scale presets, bucket sizes, and W/H; `step` 2 for video. A Resize fit shows as a preset. */
export function SizeTools({
  scale,
  fit,
  width,
  height,
  step,
  disabled,
  onScale,
  onWidth,
  onHeight,
}: {
  scale: number;
  fit: SizeFit | null;
  width: number;
  height: number;
  step: number;
  disabled: boolean;
  onScale: (scale: number) => void;
  onWidth: (width: number) => void;
  onHeight: (height: number) => void;
}) {
  const longSide = Math.max(width, height);
  const currentBucket =
    !fit && BUCKET_SIZE_PRESETS.includes(longSide as (typeof BUCKET_SIZE_PRESETS)[number])
      ? longSide
      : null;

  return (
    <>
      {fit && (
        <ToolPresets label="Fit">
          <PresetButton active disabled={disabled} onClick={() => onScale(1)}>
            {formatSizeFit(fit)}
          </PresetButton>
        </ToolPresets>
      )}
      <PresetChoices
        label="Scale"
        values={SCALE_PRESETS}
        current={fit ? null : scale}
        format={formatScale}
        disabled={disabled}
        onSelect={onScale}
      />
      <PresetChoices
        label="Long side"
        values={BUCKET_SIZE_PRESETS}
        current={currentBucket}
        format={(pixels) => `${pixels}`}
        disabled={disabled}
        onSelect={(pixels) => (width >= height ? onWidth(pixels) : onHeight(pixels))}
      />
      <PixelFields
        label="Output"
        width={width}
        height={height}
        step={step}
        disabled={disabled}
        onWidth={onWidth}
        onHeight={onHeight}
      />
    </>
  );
}

export function BlurTools({
  masks,
  hasRegions,
  disabled,
}: {
  masks: MaskRegionControls;
  hasRegions: boolean;
  disabled: boolean;
}) {
  return (
    <>
      <ToolGroup label="Regions" className="edit-panel__tool-actions">
        <Button
          icon={iconPlus}
          disabled={disabled || masks.maskLimitReached}
          onClick={masks.addMask}
          size="sm"
        >
          Add
        </Button>
        <Button
          icon={iconTrash2}
          disabled={disabled || !hasRegions}
          onClick={masks.clearMasks}
          size="sm"
        >
          Clear
        </Button>
      </ToolGroup>
      <ToolChoices
        label="Blur style"
        value={masks.maskMode}
        options={MASK_MODES.map((mode) => ({ value: mode.id, label: mode.label }))}
        disabled={disabled}
        onChange={masks.setMaskMode}
      />
      <ToolChoices
        label="Strength"
        value={masks.maskStrength}
        options={MASK_STRENGTHS.map((strength) => ({
          value: strength.value,
          label: strength.label,
        }))}
        // A blackout has nothing to measure, so its strength would go nowhere.
        disabled={disabled || masks.maskMode === "blackout"}
        onChange={masks.setMaskStrength}
      />
    </>
  );
}

interface DraftActions {
  hasBackup: boolean;
  dirty: boolean;
  /** Unsaved work Apply does not take, such as an Auto measurement or an undecided fill: Reset
   * drops it. */
  pending: boolean;
  resetDraft: () => void;
  apply: () => void;
}

interface RenderProgress {
  /** 0 to 1, or null until the render first reports. */
  progress: number | null;
  onCancel: () => void;
}

/** Stands in for the actions while Apply runs: progress and Cancel, or a quick save notice. */
export function ApplyProgress({ label, render }: { label: string; render?: RenderProgress }) {
  if (!render) {
    return (
      <div className="edit-panel__actions">
        <span className="edit-panel__rendering" role="status">
          <Icon icon={iconLoader2} spin />
          {label}
        </span>
      </div>
    );
  }
  const percent = render.progress === null ? null : Math.round(render.progress * 100);
  return (
    <div className="edit-panel__actions">
      <span
        className="edit-panel__rendering"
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

/** Revert, Reset and Apply; the panels swap this row for `ApplyProgress` while Apply runs. */
export function EditActions({
  edit,
  disabled,
  onRevertRequested,
}: {
  edit: DraftActions;
  disabled: boolean;
  onRevertRequested: () => void;
}) {
  return (
    <div className="edit-panel__actions">
      {edit.hasBackup && (
        <Button
          icon={iconUndo2}
          variant="warning"
          disabled={disabled}
          onClick={onRevertRequested}
          size="sm"
        >
          Revert original
        </Button>
      )}
      <Button
        disabled={disabled || (!edit.dirty && !edit.pending)}
        onClick={edit.resetDraft}
        size="sm"
      >
        Reset
      </Button>
      <Button
        className="edit-panel__apply"
        disabled={disabled || !edit.dirty || edit.pending}
        onClick={edit.apply}
        variant="primary"
        size="sm"
      >
        Apply
      </Button>
    </div>
  );
}
