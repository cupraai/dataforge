import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { WATERMARK_IMAGE_URL } from "@/features/automation/api/jobs";
import { ComfyPresetMap } from "@/features/automation/components/ComfyPresetMap";
import { ComfyPromptField } from "@/features/automation/components/ComfyPromptField";
import { CustomInputField } from "@/features/automation/components/CustomInputField";
import { ShowcaseSetMenu } from "@/features/automation/components/ShowcaseSetMenu";
import { ShowcaseSubjects } from "@/features/automation/components/ShowcaseSubjects";
import { StartFilePicker } from "@/features/automation/components/StartFilePicker";
import {
  JobBeforeAfterTable,
  JobNotice,
} from "@/features/automation/components/jobSheet/JobSheetPrimitives";
import type { ShowcaseLoras } from "@/features/automation/hooks/useShowcaseLoras";
import { parseInput } from "@/features/automation/lib/comfyInputs";
import {
  hasAnyExtension,
  type ComfyRunSheetDraft,
  type JobDraftMap,
} from "@/features/automation/lib/jobSheetRegistry";
import { describeLora, loraLabel } from "@/features/automation/lib/showcase";
import type { EmbeddedGenerateWorkflow } from "@/features/automation/types";
import { optionalThumbnailUrl } from "@/features/gallery/api/media";
import { mediaCacheKey } from "@/features/gallery/lib/thumbnail";
import {
  COMFY_CAPTION_TOKEN,
  LORA_STRENGTH_LIMIT,
  MAX_COMFY_GENERATE_COUNT,
  MAX_COMFY_GENERATE_PREFIX_LENGTH,
  MAX_RESIZE_MEGAPIXELS,
  MAX_SHOWCASE_ITEM_LORAS,
  MAX_SHOWCASE_ITEMS,
  MAX_SHOWCASE_LABEL_LENGTH,
  MAX_SPLIT_CLIP_SECONDS,
  MAX_TRIM_LENGTH_SECONDS,
  MIN_SPLIT_CLIP_SECONDS,
  MIN_TRIM_LENGTH_SECONDS,
  VIDEO_EDIT_EXTENSIONS,
  VIDEO_FRAME_RATES,
} from "@/shared/constants";
import {
  iconArrowDown,
  iconArrowUp,
  iconChevronDown,
  iconCopy,
  iconGrid2x2,
  iconImage,
  iconPlus,
  iconUpload,
  iconX,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatCount } from "@/shared/lib/format";
import { fittedSize } from "@/shared/lib/sizeFit";
import type {
  ComfyInputValue,
  ComfyPresetSummary,
  ComfyRunMode,
  ComfyShowcaseItem,
  ComfyWorkflowMapRequest,
  GalleryItem,
  ResizeMode,
  SceneSensitivity,
  SplitVideoMode,
  TrimVideoKeep,
  VideoFrameRate,
  WatermarkImageInfo,
  WatermarkOpacity,
  WatermarkPosition,
  WatermarkSizeName,
} from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { Checkbox } from "@/shared/ui/Checkbox";
import { Field, TextInput } from "@/shared/ui/Field";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { NumberField } from "@/shared/ui/NumberField";
import { SearchSelect } from "@/shared/ui/SearchSelect";
import { SegmentedControl, type SegmentOption } from "@/shared/ui/SegmentedControl";
import { Select } from "@/shared/ui/Select";
import { Slider } from "@/shared/ui/Slider";

const RESIZE_MODE_OPTIONS: readonly SegmentOption<ResizeMode>[] = [
  { value: "larger", label: "Only larger" },
  { value: "smaller", label: "Only smaller" },
  { value: "both", label: "Both" },
];

const TRIM_KEEP_OPTIONS: readonly SegmentOption<TrimVideoKeep>[] = [
  { value: "start", label: "Start" },
  { value: "middle", label: "Middle" },
  { value: "end", label: "End" },
];

const SPLIT_MODE_OPTIONS: readonly SegmentOption<SplitVideoMode>[] = [
  { value: "scenes", label: "At scene changes" },
  { value: "interval", label: "Evenly" },
];

const SENSITIVITY_OPTIONS: readonly SegmentOption<SceneSensitivity>[] = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
];

const SENSITIVITY_HINTS: Record<SceneSensitivity, string> = {
  low: "Only hard cuts.",
  medium: "Cuts and big changes.",
  high: "Also quick camera moves.",
};

const WATERMARK_SIZE_OPTIONS: readonly SegmentOption<WatermarkSizeName>[] = [
  { value: "small", label: "Small" },
  { value: "medium", label: "Medium" },
  { value: "large", label: "Large" },
];

const WATERMARK_POSITION_SLOTS: ReadonlyArray<{
  key: string;
  position: Exclude<WatermarkPosition, "tiled"> | null;
  label: string;
}> = [
  { key: "tl", position: "top_left", label: "Top left" },
  { key: "tc", position: null, label: "" },
  { key: "tr", position: "top_right", label: "Top right" },
  { key: "cl", position: null, label: "" },
  { key: "cc", position: "center", label: "Center" },
  { key: "cr", position: null, label: "" },
  { key: "bl", position: "bottom_left", label: "Bottom left" },
  { key: "bc", position: null, label: "" },
  { key: "br", position: "bottom_right", label: "Bottom right" },
];

const WATERMARK_POSITION_LABELS: Record<WatermarkPosition, string> = {
  top_left: "Top left",
  top_right: "Top right",
  center: "Center",
  bottom_left: "Bottom left",
  bottom_right: "Bottom right",
  tiled: "Tiled",
};

const WATERMARK_TEXT_SCALE: Record<WatermarkSizeName, number> = {
  small: 3,
  medium: 4.5,
  large: 6.5,
};

const WATERMARK_IMAGE_SCALE: Record<WatermarkSizeName, number> = {
  small: 12,
  medium: 20,
  large: 30,
};

const COMFY_CAPTION_TOKENS = [COMFY_CAPTION_TOKEN] as const;

/* ---------- 13. Auto-adjust ---------- */

export function AutoAdjustForm({
  value,
  onChange,
  disabled,
}: {
  value: JobDraftMap["auto_adjust"];
  onChange: (patch: Partial<JobDraftMap["auto_adjust"]>) => void;
  disabled?: boolean;
}) {
  return (
    <>
      <Checkbox
        label="Replace earlier adjustments"
        hint="Every color tool goes back to zero first, discarding changes made by hand."
        disabled={disabled || value.reset_adjustments}
        checked={!value.reset_adjustments && value.replace_adjustments}
        onChange={(replace_adjustments) => onChange({ replace_adjustments })}
      />
      <Checkbox
        label="Reset all color adjustments to zero"
        hint="Clears color without applying the wand. Crops, masks and all other edits are kept."
        disabled={disabled}
        checked={value.reset_adjustments}
        onChange={(reset_adjustments) => onChange({ reset_adjustments })}
      />
    </>
  );
}

export function AutoAdjustSample({
  activeItems,
  reset,
}: {
  activeItems: readonly GalleryItem[];
  reset: boolean;
}) {
  const pics = activeItems.filter((item) => item.media_type !== "audio").slice(0, 4);
  if (pics.length === 0) return null;
  return (
    <>
      <div className="job-pics">
        {pics.map((item) => {
          const url = optionalThumbnailUrl(
            item.path,
            240,
            mediaCacheKey(item.modified_at, item.size),
          );
          return (
            <figure key={item.path} className="job-pics__item">
              <img src={url} alt={item.name} loading="lazy" />
              {!reset && (
                <img
                  className="job-pics__half"
                  src={url}
                  alt=""
                  aria-hidden="true"
                  loading="lazy"
                />
              )}
            </figure>
          );
        })}
      </div>
      {!reset && <p className="job-sample-note">Left as it is, right adjusted.</p>}
    </>
  );
}

/* ---------- 14. Resize ---------- */

export function ResizeForm({
  value,
  onChange,
  disabled,
}: {
  value: JobDraftMap["resize"];
  onChange: (patch: Partial<JobDraftMap["resize"]>) => void;
  disabled?: boolean;
}) {
  const modeLabelId = useId();
  const mpId = useId();
  const locked = disabled || Boolean(value.reset_size);
  const sliderMax = Math.min(MAX_RESIZE_MEGAPIXELS, Math.max(4, Math.ceil(value.megapixels)));

  const multipleValues = useMemo(() => {
    const base = [8, 16, 32, 64];
    if (Number.isInteger(value.multiple) && value.multiple >= 1 && !base.includes(value.multiple)) {
      return [...base, value.multiple].sort((a, b) => a - b);
    }
    return base;
  }, [value.multiple]);

  const multipleOptions = multipleValues.map((n) => ({
    value: String(n),
    label: String(n),
  }));

  const fpsOptions = [
    { value: "", label: "Keep" },
    ...VIDEO_FRAME_RATES.map((fps) => ({ value: String(fps), label: `${fps} fps` })),
  ];

  return (
    <>
      <div className="field">
        <span id={modeLabelId} className="field__label">
          Resize
        </span>
        <SegmentedControl
          labelledBy={modeLabelId}
          value={value.mode}
          options={RESIZE_MODE_OPTIONS}
          stretch
          disabled={locked}
          onChange={(mode) => onChange({ mode })}
        />
      </div>

      <div className="field">
        <div className="field__label-row">
          <label htmlFor={mpId} className="field__label">
            Megapixels
          </label>
          <span className="job-form__slider-val">{value.megapixels.toFixed(2)} MP</span>
        </div>
        <Slider
          id={mpId}
          min={0.25}
          max={sliderMax}
          step={0.05}
          value={Math.min(sliderMax, Math.max(0.25, value.megapixels))}
          disabled={locked}
          onChange={(event) => onChange({ megapixels: Number(event.target.value) })}
        />
      </div>

      <div className="job-form__cols">
        <Field label="Multiple of (px)">
          {(control) => (
            <Select
              id={control.id}
              value={String(value.multiple)}
              disabled={locked}
              className="job-form__select"
              onChange={(event) => onChange({ multiple: Number(event.currentTarget.value) })}
            >
              {multipleOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Video frame rate">
          {(control) => (
            <Select
              id={control.id}
              value={value.frame_rate ? String(value.frame_rate) : ""}
              disabled={locked}
              className="job-form__select"
              onChange={(event) => {
                const next = event.currentTarget.value;
                onChange({ frame_rate: next ? (Number(next) as VideoFrameRate) : null });
              }}
            >
              {fpsOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>

      <Checkbox
        label="Reset size to the original"
        hint="Clears earlier resizes. Crops, masks and all other edits are kept."
        checked={Boolean(value.reset_size)}
        disabled={disabled}
        onChange={(reset_size) => onChange({ reset_size })}
      />
    </>
  );
}

export function ResizeSample({
  activeItems,
  value,
}: {
  activeItems: readonly GalleryItem[];
  value: JobDraftMap["resize"];
}) {
  if (value.reset_size) return null;
  const fit = { megapixels: value.megapixels, multiple: value.multiple, mode: value.mode };
  const rows = activeItems
    .filter((item) => item.width && item.height)
    .slice(0, 6)
    .map((item) => {
      const isVideo = hasAnyExtension(item.name, VIDEO_EDIT_EXTENSIONS);
      const target = fittedSize({ width: item.width!, height: item.height! }, fit, isVideo);
      return {
        key: item.path,
        before: (
          <>
            <span>{item.name}</span>
            <span className="job-ba__sub">
              {item.width} × {item.height}
            </span>
          </>
        ),
        after: target ? `${target.width} × ${target.height}` : `${item.width} × ${item.height}`,
      };
    });
  return <JobBeforeAfterTable rows={rows} />;
}

/* ---------- 15. Trim to length ---------- */

export function TrimVideoForm({
  value,
  onChange,
  disabled,
}: {
  value: JobDraftMap["trim_video"];
  onChange: (patch: Partial<JobDraftMap["trim_video"]>) => void;
  disabled?: boolean;
}) {
  const keepLabelId = useId();
  const locked = disabled || Boolean(value.reset_trim);
  return (
    <>
      <NumberField
        above
        label="Longest length"
        unit="s"
        min={MIN_TRIM_LENGTH_SECONDS}
        max={MAX_TRIM_LENGTH_SECONDS}
        step={0.5}
        value={value.max_seconds}
        disabled={locked}
        onChange={(max_seconds) => onChange({ max_seconds: max_seconds ?? 5 })}
      />
      <div className="field">
        <span id={keepLabelId} className="field__label">
          Keep
        </span>
        <SegmentedControl
          labelledBy={keepLabelId}
          value={value.keep}
          options={TRIM_KEEP_OPTIONS}
          stretch
          disabled={locked}
          onChange={(keep) => onChange({ keep })}
        />
      </div>
      <Checkbox
        label="Clear the trim"
        hint="Restores each video's full length instead. All other edits are kept."
        checked={Boolean(value.reset_trim)}
        disabled={disabled}
        onChange={(reset_trim) => onChange({ reset_trim })}
      />
    </>
  );
}

export function TrimVideoSample({
  activeItems,
  value,
}: {
  activeItems: readonly GalleryItem[];
  value: JobDraftMap["trim_video"];
}) {
  if (value.reset_trim) return null;
  const videos = activeItems.filter((item) => (item.duration ?? 0) > value.max_seconds).slice(0, 6);
  if (videos.length === 0) return null;
  return (
    <div className="job-cuts">
      {videos.map((item) => {
        const dur = item.duration ?? value.max_seconds;
        const pct = Math.min(100, Math.max(4, (value.max_seconds / dur) * 100));
        const left =
          value.keep === "start" ? 0 : value.keep === "end" ? 100 - pct : (100 - pct) / 2;
        return (
          <div key={item.path} className="job-cut">
            <b className="job-cut__name">{item.name}</b>
            <span className="job-cut__dur">
              {dur.toFixed(2)} s &rarr; {value.max_seconds.toFixed(2)} s
            </span>
            <div className="job-cut__track" aria-hidden="true">
              <span className="job-cut__kept" style={{ left: `${left}%`, width: `${pct}%` }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ---------- 16. Split into clips ---------- */

export function SplitVideoForm({
  value,
  onChange,
  disabled,
}: {
  value: JobDraftMap["split_video"];
  onChange: (patch: Partial<JobDraftMap["split_video"]>) => void;
  disabled?: boolean;
}) {
  const cutLabelId = useId();
  const sensLabelId = useId();
  const fpsOptions = [
    { value: "", label: "Keep each video's rate" },
    ...VIDEO_FRAME_RATES.map((fps) => ({ value: String(fps), label: `${fps} fps` })),
  ];

  return (
    <>
      <div className="field">
        <span id={cutLabelId} className="field__label">
          Cut
        </span>
        <SegmentedControl
          labelledBy={cutLabelId}
          value={value.mode}
          options={SPLIT_MODE_OPTIONS}
          stretch
          disabled={disabled}
          onChange={(mode) => onChange({ mode })}
        />
      </div>

      {value.mode === "scenes" && (
        <div className="field">
          <span id={sensLabelId} className="field__label">
            Scene sensitivity
          </span>
          <SegmentedControl
            labelledBy={sensLabelId}
            value={value.sensitivity}
            options={SENSITIVITY_OPTIONS}
            stretch
            disabled={disabled}
            onChange={(sensitivity) => onChange({ sensitivity })}
          />
          <p className="field__hint">{SENSITIVITY_HINTS[value.sensitivity]}</p>
        </div>
      )}

      <div className="job-form__cols">
        {value.mode === "scenes" ? (
          <NumberField
            above
            label="Longest clip"
            unit="s"
            min={MIN_SPLIT_CLIP_SECONDS}
            max={MAX_SPLIT_CLIP_SECONDS}
            step={0.5}
            value={value.longest_seconds}
            disabled={disabled}
            onChange={(longest_seconds) => onChange({ longest_seconds: longest_seconds ?? 5 })}
          />
        ) : (
          <NumberField
            above
            label="Clip length"
            unit="s"
            min={MIN_SPLIT_CLIP_SECONDS}
            max={MAX_SPLIT_CLIP_SECONDS}
            step={0.5}
            value={value.interval_seconds}
            disabled={disabled}
            onChange={(interval_seconds) => onChange({ interval_seconds: interval_seconds ?? 5 })}
          />
        )}
        <NumberField
          above
          label="Shortest clip"
          unit="s"
          min={0}
          max={MAX_SPLIT_CLIP_SECONDS}
          step={0.5}
          value={value.shortest_seconds}
          disabled={disabled}
          onChange={(shortest_seconds) => onChange({ shortest_seconds: shortest_seconds ?? 1 })}
        />
      </div>

      <Field label="Frame rate">
        {(control) => (
          <Select
            id={control.id}
            value={value.frame_rate ? String(value.frame_rate) : ""}
            disabled={disabled}
            className="job-form__select"
            onChange={(event) => {
              const next = event.currentTarget.value;
              onChange({ frame_rate: next ? (Number(next) as VideoFrameRate) : null });
            }}
          >
            {fpsOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        )}
      </Field>
    </>
  );
}

/* ---------- 17. Watermark ---------- */

export interface PickedWatermarkPng {
  file: File;
  url: string;
  width: number;
  height: number;
}

function WatermarkPlaceControls({
  size,
  opacity,
  position,
  disabled,
  onChangeSize,
  onChangeOpacity,
  onChangePosition,
}: {
  size: WatermarkSizeName;
  opacity: WatermarkOpacity;
  position: WatermarkPosition;
  disabled?: boolean;
  onChangeSize: (size: WatermarkSizeName) => void;
  onChangeOpacity: (opacity: WatermarkOpacity) => void;
  onChangePosition: (position: WatermarkPosition) => void;
}) {
  const sizeLabelId = useId();
  const opacityId = useId();
  const isTiled = position === "tiled";
  return (
    <div className="job-wm-place">
      <div className="job-wm-place__sliders">
        <div className="field">
          <span id={sizeLabelId} className="field__label">
            Size
          </span>
          <SegmentedControl
            labelledBy={sizeLabelId}
            size="sm"
            value={size}
            options={WATERMARK_SIZE_OPTIONS}
            stretch
            disabled={disabled}
            onChange={onChangeSize}
          />
        </div>
        <div className="field">
          <div className="field__label-row">
            <label htmlFor={opacityId} className="field__label">
              Opacity
            </label>
            <span className="job-form__slider-val">{opacity}%</span>
          </div>
          <Slider
            id={opacityId}
            min={25}
            max={100}
            step={25}
            value={opacity}
            disabled={disabled}
            onChange={(event) => onChangeOpacity(Number(event.target.value) as WatermarkOpacity)}
          />
        </div>
      </div>

      <div className="job-wm-place__pos">
        <div className="job-wm-pos9" role="radiogroup" aria-label="Position">
          {WATERMARK_POSITION_SLOTS.map((slot) =>
            slot.position ? (
              <button
                key={slot.key}
                type="button"
                role="radio"
                aria-checked={position === slot.position}
                aria-label={slot.label}
                disabled={disabled}
                className="job-wm-pos9__cell"
                onClick={() => onChangePosition(slot.position!)}
              />
            ) : (
              <span key={slot.key} className="job-wm-pos9__gap" aria-hidden="true" />
            ),
          )}
        </div>
        <Button
          size="sm"
          icon={iconGrid2x2}
          pressed={isTiled}
          disabled={disabled}
          className="job-wm-place__tiled"
          onClick={() => onChangePosition(isTiled ? "bottom_right" : "tiled")}
        >
          Tiled
        </Button>
        <small className="job-wm-place__label">{WATERMARK_POSITION_LABELS[position]}</small>
      </div>
    </div>
  );
}

export function WatermarkForm({
  value,
  onChange,
  storedImage,
  pickedPng,
  onPickPng,
  onClearPickedPng,
  disabled,
}: {
  value: JobDraftMap["watermark"];
  onChange: (patch: Partial<JobDraftMap["watermark"]>) => void;
  storedImage: WatermarkImageInfo | undefined;
  pickedPng: PickedWatermarkPng | null;
  onPickPng: (file: File) => void;
  onClearPickedPng: () => void;
  disabled?: boolean;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [pickError, setPickError] = useState<string | null>(null);

  const previewUrl = pickedPng
    ? pickedPng.url
    : storedImage?.available
      ? `${WATERMARK_IMAGE_URL}?v=${storedImage.revision ?? ""}`
      : null;
  const imageLabel = pickedPng
    ? pickedPng.file.name
    : storedImage?.available
      ? "Saved PNG"
      : "No image chosen";
  const imageMeta = pickedPng
    ? `PNG, ${pickedPng.width} × ${pickedPng.height} px`
    : storedImage?.available && storedImage.width && storedImage.height
      ? `PNG, ${storedImage.width} × ${storedImage.height} px`
      : "PNG only";

  const handleFile = (file: File | undefined) => {
    if (!file) return;
    if (file.type !== "image/png" && !file.name.toLowerCase().endsWith(".png")) {
      setPickError("Choose a PNG file.");
      return;
    }
    setPickError(null);
    onPickPng(file);
  };

  return (
    <>
      <section
        className={classNames("job-mark-group", !value.text_enabled && "job-mark-group--shut")}
      >
        <Checkbox
          variant="switch"
          label={<b>Text</b>}
          checked={value.text_enabled}
          disabled={disabled}
          onChange={(text_enabled) => onChange({ text_enabled })}
        />
        {value.text_enabled && (
          <div className="job-mark-group__body">
            <Field
              label="Watermark text"
              hint="White with a dark outline, on every frame of a video."
            >
              {(control) => (
                <TextInput
                  {...control}
                  maxLength={120}
                  value={value.text}
                  disabled={disabled}
                  placeholder="e.g. (c) Sample Studio"
                  onChange={(event) => onChange({ text: event.target.value })}
                />
              )}
            </Field>
            <WatermarkPlaceControls
              size={value.size}
              opacity={value.opacity}
              position={value.position}
              disabled={disabled}
              onChangeSize={(size) => onChange({ size })}
              onChangeOpacity={(opacity) => onChange({ opacity })}
              onChangePosition={(position) => onChange({ position })}
            />
          </div>
        )}
      </section>

      <section
        className={classNames("job-mark-group", !value.image_enabled && "job-mark-group--shut")}
      >
        <Checkbox
          variant="switch"
          label={<b>Image</b>}
          checked={value.image_enabled}
          disabled={disabled}
          onChange={(image_enabled) => onChange({ image_enabled })}
        />
        {value.image_enabled && (
          <div className="job-mark-group__body">
            <Field
              label="Watermark image"
              error={pickError ?? undefined}
              hint="A logo or signature with a transparent background works best."
            >
              {(control) => (
                <div className="job-png-row">
                  <span className="job-png-row__thumb">
                    {previewUrl ? (
                      <img
                        src={previewUrl}
                        alt="Watermark preview"
                        style={{ opacity: value.image_opacity / 100 }}
                      />
                    ) : (
                      <Icon icon={iconImage} />
                    )}
                  </span>
                  <span className="job-png-row__meta">
                    <b>{imageLabel}</b>
                    <small>{imageMeta}</small>
                  </span>
                  <Button
                    size="sm"
                    icon={iconUpload}
                    disabled={disabled}
                    onClick={() => fileRef.current?.click()}
                  >
                    {previewUrl ? "Replace PNG..." : "Choose PNG..."}
                  </Button>
                  {pickedPng && (
                    <IconButton
                      icon={iconX}
                      label="Clear selected image"
                      disabled={disabled}
                      onClick={onClearPickedPng}
                    />
                  )}
                  <input
                    ref={fileRef}
                    id={control.id}
                    type="file"
                    accept="image/png"
                    hidden
                    onChange={(event) => {
                      handleFile(event.currentTarget.files?.[0]);
                      event.currentTarget.value = "";
                    }}
                  />
                </div>
              )}
            </Field>
            <WatermarkPlaceControls
              size={value.image_size}
              opacity={value.image_opacity}
              position={value.image_position}
              disabled={disabled}
              onChangeSize={(image_size) => onChange({ image_size })}
              onChangeOpacity={(image_opacity) => onChange({ image_opacity })}
              onChangePosition={(image_position) => onChange({ image_position })}
            />
          </div>
        )}
      </section>

      <Checkbox
        label="Strip metadata from the copies"
        hint="EXIF, XMP and video tags."
        checked={value.strip_metadata}
        disabled={disabled}
        onChange={(strip_metadata) => onChange({ strip_metadata })}
      />
    </>
  );
}

function WatermarkedPreviewBox({
  item,
  value,
  imageUrl,
}: {
  item: GalleryItem;
  value: JobDraftMap["watermark"];
  imageUrl: string | null;
}) {
  const thumb = optionalThumbnailUrl(item.path, 480, mediaCacheKey(item.modified_at, item.size));
  const showText = value.text_enabled && Boolean(value.text.trim());
  const showImage = value.image_enabled && Boolean(imageUrl);
  return (
    <div className="job-wm-box">
      <img src={thumb} alt={item.name} />
      {showImage && imageUrl && (
        <div
          className={classNames(
            "job-wm-layer",
            "job-wm-layer--image",
            `job-wm-layer--${value.image_position}`,
          )}
          style={
            {
              "--wm-size": WATERMARK_IMAGE_SCALE[value.image_size],
              "--wm-op": value.image_opacity / 100,
            } as React.CSSProperties
          }
        >
          {Array.from({ length: value.image_position === "tiled" ? 16 : 1 }, (_, i) => (
            <img key={i} src={imageUrl} alt="" aria-hidden="true" />
          ))}
        </div>
      )}
      {showText && (
        <div
          className={classNames(
            "job-wm-layer",
            "job-wm-layer--text",
            `job-wm-layer--${value.position}`,
          )}
          style={
            {
              "--wm-size": WATERMARK_TEXT_SCALE[value.size],
              "--wm-op": value.opacity / 100,
            } as React.CSSProperties
          }
        >
          {Array.from({ length: value.position === "tiled" ? 16 : 1 }, (_, i) => (
            <span key={i}>{value.text.trim()}</span>
          ))}
        </div>
      )}
    </div>
  );
}

export function WatermarkSample({
  activeItems,
  value,
  storedImage,
  pickedPng,
}: {
  activeItems: readonly GalleryItem[];
  value: JobDraftMap["watermark"];
  storedImage: WatermarkImageInfo | undefined;
  pickedPng: PickedWatermarkPng | null;
}) {
  const images = activeItems.filter((item) => item.media_type === "image");
  const wide =
    images.find((item) => item.width && item.height && item.width / item.height > 1.15) ??
    images[0];
  const tall = images.find(
    (item) =>
      item.path !== wide?.path && item.width && item.height && item.width / item.height < 0.9,
  );
  const imageUrl = pickedPng
    ? pickedPng.url
    : storedImage?.available
      ? `${WATERMARK_IMAGE_URL}?v=${storedImage.revision ?? ""}`
      : null;

  if (!wide) return null;
  return (
    <>
      <WatermarkedPreviewBox item={wide} value={value} imageUrl={imageUrl} />
      {tall && (
        <div className="job-wm-small">
          <WatermarkedPreviewBox item={tall} value={value} imageUrl={imageUrl} />
          <p className="job-sample-note">
            Sizes follow the width of each picture, so portraits match.
          </p>
        </div>
      )}
    </>
  );
}

/* ---------- 18. Run ComfyUI workflow ---------- */

export function ComfyRunForm({
  value,
  onChange,
  presets,
  selectedPreset,
  presetMissing,
  embedded,
  editOnly,
  folderItems,
  disabled,
}: {
  value: ComfyRunSheetDraft;
  onChange: (patch: Partial<ComfyRunSheetDraft>) => void;
  presets: readonly ComfyPresetSummary[];
  selectedPreset: ComfyPresetSummary | null;
  presetMissing: boolean;
  embedded?: EmbeddedGenerateWorkflow;
  editOnly?: boolean;
  folderItems: readonly GalleryItem[];
  disabled?: boolean;
}) {
  const modeLabelId = useId();
  const generating = Boolean(
    embedded || (!editOnly && (selectedPreset?.generates === true || value.mode === "generate")),
  );
  const effectiveMode: ComfyRunMode = generating ? "generate" : "edit";
  const visiblePresets = useMemo(
    () =>
      presets.filter((preset) => {
        if (editOnly) return preset.generates !== true;
        if (generating) return preset.generates === true || preset.source_kind !== null;
        return preset.generates !== true;
      }),
    [editOnly, generating, presets],
  );

  const presetOptions = visiblePresets.map((preset) => ({
    value: preset.name,
    label: preset.name,
  }));
  if (value.preset && !presetOptions.some((option) => option.value === value.preset)) {
    presetOptions.unshift({ value: value.preset, label: value.preset });
  }

  const promptBlocked = embedded
    ? !embedded.generation.accepts_prompt
    : selectedPreset?.accepts_prompt === false;
  const seedBlocked = embedded
    ? !embedded.generation.accepts_seed
    : generating
      ? selectedPreset?.accepts_generation_seed === false
      : selectedPreset?.accepts_seed === false;
  const startKind = embedded
    ? embedded.generation.source_kind
    : (selectedPreset?.source_kind ?? null);

  const presetHint = embedded
    ? `The workflow stored in ${embedded.mediaName} (${embedded.branch.label}).`
    : selectedPreset?.source_kind
      ? `Loads a ${selectedPreset.source_kind === "video" ? "video" : "picture"}${generating ? " to start from, if you choose one." : "."}`
      : selectedPreset
        ? "Makes pictures without a source."
        : undefined;

  return (
    <>
      {!editOnly && !embedded && (
        <div className="field">
          <span id={modeLabelId} className="field__label">
            What the run does
          </span>
          <SegmentedControl
            labelledBy={modeLabelId}
            value={effectiveMode}
            options={[
              {
                value: "edit",
                label: "Edit files",
                disabled:
                  selectedPreset?.generates === true && presets.every((p) => p.generates === true),
              },
              { value: "generate", label: "Generate new files" },
            ]}
            stretch
            disabled={disabled}
            onChange={(mode) => {
              const canKeep =
                mode === "generate" ? selectedPreset !== null : selectedPreset?.generates !== true;
              const fallback =
                mode === "edit" ? presets.find((preset) => preset.generates !== true) : presets[0];
              onChange({
                mode,
                ...(!canKeep && fallback ? { preset: fallback.name, inputs: {} } : {}),
              });
            }}
          />
        </div>
      )}

      {embedded ? (
        <JobNotice title={`${embedded.mediaName}: ${embedded.branch.label}`}>
          Uses the workflow embedded in this file to generate new files.
        </JobNotice>
      ) : (
        <Field
          label="Preset"
          hint={presetHint}
          error={
            presetMissing
              ? `${value.preset} is no longer listed. Choose another preset.`
              : presets.length === 0
                ? "No ComfyUI workflow presets found."
                : undefined
          }
        >
          {(control) => (
            <Select
              id={control.id}
              value={value.preset}
              disabled={disabled || presetOptions.length === 0}
              className="job-form__select"
              onChange={(event) => onChange({ preset: event.currentTarget.value, inputs: {} })}
            >
              {(presetOptions.length > 0
                ? presetOptions
                : [{ value: "", label: "No presets available" }]
              ).map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
      )}

      {promptBlocked ? (
        <p className="job-form__empty-note">
          Runs its saved prompt: this preset has no prompt input.
        </p>
      ) : (
        <ComfyPromptField
          value={value.prompt_text}
          blocked={false}
          disabled={Boolean(disabled)}
          placeholder={
            generating
              ? `Empty runs the prompt saved in the ${embedded ? "workflow" : "preset"}.`
              : "Describe what to change; {caption} inserts each file's caption."
          }
          hint={
            generating
              ? `Empty runs the prompt saved in the ${embedded ? "workflow" : "preset"}.`
              : `${COMFY_CAPTION_TOKEN} is replaced by each file's caption.`
          }
          tokens={generating ? undefined : COMFY_CAPTION_TOKENS}
          onChange={(prompt_text) => onChange({ prompt_text })}
        />
      )}

      {(!seedBlocked || (selectedPreset?.inputs.length ?? 0) > 0) && (
        <div className="job-form__cols">
          {!seedBlocked && (
            <Field label="Seed">
              {(control) => (
                <TextInput
                  {...control}
                  type="number"
                  inputMode="numeric"
                  value={value.seed}
                  disabled={disabled}
                  placeholder={
                    generating
                      ? "Random"
                      : selectedPreset?.saved_seed !== null &&
                          selectedPreset?.saved_seed !== undefined
                        ? String(selectedPreset.saved_seed)
                        : "Preset's own"
                  }
                  onChange={(event) => onChange({ seed: event.target.value })}
                />
              )}
            </Field>
          )}
          {selectedPreset?.inputs.map((input) => (
            <CustomInputField
              key={input.name}
              input={input}
              text={value.inputs[input.name] ?? ""}
              disabled={Boolean(disabled)}
              onChange={(text) => onChange({ inputs: { ...value.inputs, [input.name]: text } })}
            />
          ))}
        </div>
      )}

      {generating && startKind && (
        <Field label={`Start ${startKind}, optional`}>
          {() => (
            <StartFilePicker
              kind={startKind}
              value={value.start_path}
              items={folderItems}
              disabled={Boolean(disabled)}
              onChange={(start_path) => onChange({ start_path })}
            />
          )}
        </Field>
      )}

      {generating ? (
        <>
          <div className="job-form__cols">
            <NumberField
              above
              label="Generations"
              min={1}
              max={MAX_COMFY_GENERATE_COUNT}
              step={1}
              value={value.count}
              disabled={disabled}
              onChange={(count) => onChange({ count: count ?? 1 })}
            />
            <Field label="File name prefix">
              {(control) => (
                <TextInput
                  {...control}
                  maxLength={MAX_COMFY_GENERATE_PREFIX_LENGTH}
                  value={value.name_prefix}
                  disabled={disabled}
                  placeholder={embedded ? embedded.mediaName.replace(/\.[^.]+$/, "") : value.preset}
                  onChange={(event) => onChange({ name_prefix: event.target.value })}
                />
              )}
            </Field>
          </div>
          {!promptBlocked && (
            <Checkbox
              label="Save as caption"
              hint="Saves the prompt beside each new file."
              checked={value.caption_from_prompt}
              disabled={disabled}
              onChange={(caption_from_prompt) => onChange({ caption_from_prompt })}
            />
          )}
        </>
      ) : (
        <Checkbox
          label="Replace candidates already waiting"
          checked={value.overwrite_candidates}
          disabled={disabled}
          onChange={(overwrite_candidates) => onChange({ overwrite_candidates })}
        />
      )}
    </>
  );
}

export function ComfyRunSample({
  value,
  selectedPreset,
  embedded,
  generating,
}: {
  value: ComfyRunSheetDraft;
  selectedPreset: ComfyPresetSummary | null;
  embedded?: EmbeddedGenerateWorkflow;
  generating: boolean;
}) {
  const parsedInputs = useMemo(() => {
    const out: Record<string, ComfyInputValue> = {};
    if (!selectedPreset) return out;
    for (const input of selectedPreset.inputs) {
      const parsed = parseInput(input, value.inputs[input.name] ?? "");
      if (parsed !== null && parsed !== undefined) out[input.name] = parsed;
    }
    return out;
  }, [selectedPreset, value.inputs]);

  const parsedSeed =
    value.seed.trim() && /^\d+$/.test(value.seed.trim()) ? Number(value.seed.trim()) : null;

  const request = useMemo<ComfyWorkflowMapRequest>(
    () => ({
      preset: embedded ? "" : value.preset,
      source: embedded ? { path: embedded.mediaPath, node_id: embedded.nodeId } : null,
      mode: generating ? "generate" : "edit",
      prompt_text: value.prompt_text,
      seed: parsedSeed,
      inputs: parsedInputs,
      start_path: generating ? value.start_path : null,
    }),
    [
      embedded,
      generating,
      parsedInputs,
      parsedSeed,
      value.preset,
      value.prompt_text,
      value.start_path,
    ],
  );

  if (!embedded && !value.preset) return null;
  return <ComfyPresetMap request={request} saved={embedded?.branch} />;
}

/* ---------- 19. LoRA showcase ---------- */

function createBlankShowcaseItem(): ComfyShowcaseItem {
  return {
    label: "",
    enabled: true,
    prompt_text: "",
    subject_strength: 1,
    loras: [],
    seed: null,
    inputs: {},
    source_path: null,
  };
}

function showcaseItemTitle(item: ComfyShowcaseItem, index: number): string {
  if (item.label.trim()) return item.label.trim();
  const line = item.prompt_text.trim().split(/\r?\n/)[0] ?? "";
  if (line) return line.length > 42 ? `${line.slice(0, 41)}…` : line;
  return `Item ${index + 1}`;
}

function showcaseItemMeta(item: ComfyShowcaseItem): string {
  const parts = [
    `strength ${item.subject_strength}`,
    item.seed !== null && item.seed !== undefined ? `seed ${item.seed}` : "random seed",
    item.loras.filter((lora) => lora.enabled).length > 0
      ? `${item.loras.filter((lora) => lora.enabled).length} more LoRA`
      : null,
    item.source_path ? "start media" : null,
  ];
  return parts.filter(Boolean).join(" · ");
}

export function ComfyShowcaseForm({
  value,
  onChange,
  presets,
  loras,
  folderItems,
  disabled,
}: {
  value: JobDraftMap["comfy_showcase"];
  onChange: (patch: Partial<JobDraftMap["comfy_showcase"]>) => void;
  presets: readonly ComfyPresetSummary[];
  loras: ShowcaseLoras;
  folderItems: readonly GalleryItem[];
  disabled?: boolean;
}) {
  const subjectsLabelId = useId();
  const [openIndex, setOpenIndex] = useState<number | null>(null);

  const loraPresets = useMemo(
    () => presets.filter((preset) => preset.accepts_loras !== false),
    [presets],
  );
  const selectedPreset = loraPresets.find((preset) => preset.name === value.preset) ?? null;

  const items = value.items.length > 0 ? value.items : [createBlankShowcaseItem()];
  const enabledCount = items.filter((item) => item.enabled).length;

  const updateItems = (next: ComfyShowcaseItem[]) => onChange({ items: next });
  const editItem = (index: number, patch: Partial<ComfyShowcaseItem>) => {
    updateItems(items.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  };
  const moveItem = (index: number, delta: number) => {
    const to = index + delta;
    if (to < 0 || to >= items.length) return;
    const copy = [...items];
    [copy[index], copy[to]] = [copy[to], copy[index]];
    updateItems(copy);
    if (openIndex === index) setOpenIndex(to);
  };

  const presetOptions = loraPresets.map((preset) => ({
    value: preset.name,
    label: preset.name,
  }));
  if (value.preset && !presetOptions.some((option) => option.value === value.preset)) {
    presetOptions.unshift({ value: value.preset, label: value.preset });
  }

  const handleRowKeyDown = (event: KeyboardEvent<HTMLLIElement>, index: number) => {
    if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    event.preventDefault();
    moveItem(index, event.key === "ArrowUp" ? -1 : 1);
  };

  return (
    <>
      <Field label="Preset">
        {(control) => (
          <Select
            id={control.id}
            value={value.preset}
            disabled={disabled || presetOptions.length === 0}
            className="job-form__select"
            onChange={(event) => onChange({ preset: event.currentTarget.value })}
          >
            {(presetOptions.length > 0
              ? presetOptions
              : [{ value: "", label: "No LoRA presets available" }]
            ).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        )}
      </Field>

      <div className="field">
        <span id={subjectsLabelId} className="field__label">
          LoRA to showcase
        </span>
        <ShowcaseSubjects
          subjects={value.subject_loras}
          loras={loras}
          labelledById={subjectsLabelId}
          disabled={Boolean(disabled)}
          onChange={(subject_loras) => onChange({ subject_loras })}
        />
        <p className="field__hint">
          {value.subject_loras.length > 1
            ? "Every item renders once per LoRA, on the same seed."
            : "Add more to compare them on one sheet."}
        </p>
      </div>

      <div className="field">
        <div className="field__label-row">
          <span className="field__label">Items</span>
          <div className="job-form__label-tools">
            <ShowcaseSetMenu
              content={value.preset ? { preset: value.preset, items } : null}
              disabled={disabled}
              onLoad={(loaded) => {
                onChange({ preset: loaded.preset, items: loaded.items });
                setOpenIndex(null);
              }}
            />
            <Button
              size="xs"
              variant="text"
              icon={iconPlus}
              disabled={disabled || items.length >= MAX_SHOWCASE_ITEMS}
              onClick={() => {
                updateItems([...items, createBlankShowcaseItem()]);
                setOpenIndex(items.length);
              }}
            >
              Add
            </Button>
          </div>
        </div>

        <ol className="job-item-list">
          {items.map((item, index) => {
            const expanded = openIndex === index;
            const excludedLoras = [
              ...value.subject_loras,
              ...item.loras.map((extra) => extra.name),
            ];
            return (
              // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Alt+Arrow reorders
              <li
                key={index}
                className={classNames(
                  "job-item-list__row",
                  expanded && "job-item-list__row--open",
                  !item.enabled && "job-item-list__row--dim",
                )}
                onKeyDown={(event) => handleRowKeyDown(event, index)}
              >
                <div className="job-item-list__head">
                  <Checkbox
                    label={<span className="visually-hidden">Render item {index + 1}</span>}
                    checked={item.enabled}
                    disabled={disabled}
                    onChange={(enabled) => editItem(index, { enabled })}
                  />
                  <button
                    type="button"
                    className="job-item-list__toggle"
                    aria-expanded={expanded}
                    onClick={() => setOpenIndex(expanded ? null : index)}
                  >
                    <span className="job-item-list__summary">
                      <b>{showcaseItemTitle(item, index)}</b>
                      <small>{showcaseItemMeta(item)}</small>
                    </span>
                    <Icon icon={iconChevronDown} className="job-item-list__chevron" />
                  </button>
                </div>

                {expanded && (
                  <div className="job-item-list__body">
                    {selectedPreset?.accepts_prompt !== false && (
                      <ComfyPromptField
                        value={item.prompt_text}
                        blocked={false}
                        disabled={Boolean(disabled)}
                        placeholder="Empty runs the saved prompt"
                        onChange={(prompt_text) => editItem(index, { prompt_text })}
                      />
                    )}

                    <div className="job-form__cols job-form__cols--three">
                      <Field label="Label">
                        {(control) => (
                          <TextInput
                            {...control}
                            maxLength={MAX_SHOWCASE_LABEL_LENGTH}
                            value={item.label}
                            disabled={disabled}
                            placeholder="From the prompt"
                            onChange={(event) => editItem(index, { label: event.target.value })}
                          />
                        )}
                      </Field>
                      <NumberField
                        above
                        label="Strength"
                        min={-LORA_STRENGTH_LIMIT}
                        max={LORA_STRENGTH_LIMIT}
                        step={0.05}
                        value={item.subject_strength}
                        disabled={disabled}
                        onChange={(subject_strength) =>
                          editItem(index, { subject_strength: subject_strength ?? 1 })
                        }
                      />
                      {selectedPreset?.accepts_generation_seed !== false && (
                        <Field label="Seed">
                          {(control) => (
                            <TextInput
                              {...control}
                              type="number"
                              inputMode="numeric"
                              value={
                                item.seed === null || item.seed === undefined
                                  ? ""
                                  : String(item.seed)
                              }
                              disabled={disabled}
                              placeholder="Random"
                              onChange={(event) => {
                                const raw = event.target.value.trim();
                                editItem(index, {
                                  seed: raw && /^\d+$/.test(raw) ? Number(raw) : null,
                                });
                              }}
                            />
                          )}
                        </Field>
                      )}
                    </div>

                    {selectedPreset && selectedPreset.inputs.length > 0 && (
                      <div className="job-form__cols">
                        {selectedPreset.inputs.map((input) => {
                          const current = item.inputs[input.name];
                          const text =
                            current === undefined
                              ? ""
                              : typeof current === "boolean"
                                ? current
                                  ? "on"
                                  : "off"
                                : String(current);
                          return (
                            <CustomInputField
                              key={input.name}
                              input={input}
                              text={text}
                              disabled={Boolean(disabled)}
                              onChange={(nextText) => {
                                const parsed = parseInput(input, nextText);
                                const nextInputs = { ...item.inputs };
                                if (parsed === null || parsed === undefined) {
                                  delete nextInputs[input.name];
                                } else {
                                  nextInputs[input.name] = parsed;
                                }
                                editItem(index, { inputs: nextInputs });
                              }}
                            />
                          );
                        })}
                      </div>
                    )}

                    {selectedPreset?.source_kind && (
                      <Field label={`Start ${selectedPreset.source_kind}, optional`}>
                        {() => (
                          <StartFilePicker
                            kind={selectedPreset.source_kind!}
                            value={item.source_path ?? null}
                            items={folderItems}
                            disabled={Boolean(disabled)}
                            onChange={(source_path) => editItem(index, { source_path })}
                          />
                        )}
                      </Field>
                    )}

                    <div className="field">
                      <div className="field__label-row">
                        <span className="field__label">More LoRAs</span>
                        <SearchSelect
                          label="Add a LoRA"
                          options={loras.options}
                          selected={excludedLoras}
                          emptyText={loras.note ?? "No LoRAs found"}
                          triggerLabel="Add"
                          triggerIcon={iconPlus}
                          disabled={disabled || item.loras.length >= MAX_SHOWCASE_ITEM_LORAS}
                          onPick={(name) => {
                            if (!excludedLoras.includes(name)) {
                              editItem(index, {
                                loras: [...item.loras, { name, strength: 1, enabled: true }],
                              });
                            }
                          }}
                        />
                      </div>
                      {item.loras.length === 0 ? (
                        <p className="field__hint">Only the showcased LoRA runs for this item.</p>
                      ) : (
                        <div className="job-extra-loras">
                          {item.loras.map((extra, extraIndex) => (
                            <div
                              key={`${extra.name}-${extraIndex}`}
                              className="job-extra-loras__row"
                            >
                              <span className="job-extra-loras__name">
                                {describeLora(extra.name).stem}
                              </span>
                              <NumberField
                                name={`Strength of ${extra.name}`}
                                size="sm"
                                width={76}
                                min={-LORA_STRENGTH_LIMIT}
                                max={LORA_STRENGTH_LIMIT}
                                step={0.05}
                                value={extra.strength}
                                disabled={disabled}
                                onChange={(strength) =>
                                  editItem(index, {
                                    loras: item.loras.map((entry, idx) =>
                                      idx === extraIndex
                                        ? { ...entry, strength: strength ?? 1 }
                                        : entry,
                                    ),
                                  })
                                }
                              />
                              <IconButton
                                icon={iconX}
                                label={`Remove ${extra.name}`}
                                disabled={disabled}
                                onClick={() =>
                                  editItem(index, {
                                    loras: item.loras.filter((_, idx) => idx !== extraIndex),
                                  })
                                }
                              />
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="job-item-list__actions">
                      <Button
                        size="xs"
                        variant="text"
                        icon={iconArrowUp}
                        disabled={disabled || index === 0}
                        onClick={() => moveItem(index, -1)}
                      >
                        Up
                      </Button>
                      <Button
                        size="xs"
                        variant="text"
                        icon={iconArrowDown}
                        disabled={disabled || index === items.length - 1}
                        onClick={() => moveItem(index, 1)}
                      >
                        Down
                      </Button>
                      <Button
                        size="xs"
                        variant="text"
                        icon={iconCopy}
                        disabled={disabled || items.length >= MAX_SHOWCASE_ITEMS}
                        onClick={() => {
                          const copy = [...items];
                          copy.splice(index + 1, 0, {
                            ...item,
                            loras: item.loras.map((lora) => ({ ...lora })),
                            inputs: { ...item.inputs },
                          });
                          updateItems(copy);
                          setOpenIndex(index + 1);
                        }}
                      >
                        Duplicate
                      </Button>
                      <span className="job-item-list__spacer" />
                      <Button
                        size="xs"
                        variant="danger"
                        icon={iconX}
                        disabled={disabled}
                        onClick={() => {
                          const remaining = items.filter((_, i) => i !== index);
                          updateItems(
                            remaining.length > 0 ? remaining : [createBlankShowcaseItem()],
                          );
                          setOpenIndex(null);
                        }}
                      >
                        Remove
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </div>

      <Field label="File name prefix">
        {(control) => (
          <TextInput
            {...control}
            maxLength={MAX_COMFY_GENERATE_PREFIX_LENGTH}
            value={value.name_prefix}
            disabled={disabled}
            placeholder={value.preset || "Preset name"}
            onChange={(event) => onChange({ name_prefix: event.target.value })}
          />
        )}
      </Field>

      <Checkbox
        label="Save as caption"
        hint="Saves each item's prompt beside its files."
        checked={value.caption_from_prompt}
        disabled={disabled}
        onChange={(caption_from_prompt) => onChange({ caption_from_prompt })}
      />

      <Checkbox
        label="Make a showcase sheet"
        hint={`${formatCount(Math.max(1, value.subject_loras.length))} ${value.subject_loras.length === 1 ? "column" : "columns"}, ${formatCount(enabledCount)} ${enabledCount === 1 ? "row" : "rows"}, with labels.`}
        checked={value.make_sheet}
        disabled={disabled}
        onChange={(make_sheet) => onChange({ make_sheet })}
      />
    </>
  );
}

export function ComfyShowcaseSample({ value }: { value: JobDraftMap["comfy_showcase"] }) {
  const enabled = value.items.filter((item) => item.enabled);
  if (value.subject_loras.length === 0 || enabled.length === 0) return null;
  const cols = value.subject_loras.slice(0, 4);
  const rows = enabled.slice(0, 6);
  return (
    <div
      className="job-showcase-grid"
      style={{ "--sheet-cols": cols.length } as React.CSSProperties}
    >
      <span />
      {cols.map((name) => (
        <b key={name} className="job-showcase-grid__col">
          {loraLabel(name, value.subject_loras)}
        </b>
      ))}
      {rows.map((item, rowIndex) => (
        <div key={rowIndex} className="job-showcase-grid__row">
          <span className="job-showcase-grid__row-label">{showcaseItemTitle(item, rowIndex)}</span>
          {cols.map((name) => (
            <span key={name} className="job-showcase-grid__cell">
              {item.source_path ? (
                <img src={optionalThumbnailUrl(item.source_path, 120)} alt="" />
              ) : (
                <Icon icon={iconImage} />
              )}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}
