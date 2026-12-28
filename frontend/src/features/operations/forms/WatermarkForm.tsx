import { useId, useRef, useState, type CSSProperties } from "react";
import { optionalThumbnailUrl } from "@/entities/asset/api/media";
import { mediaCacheKey } from "@/entities/asset/model/thumbnail";
import { WATERMARK_IMAGE_URL } from "@/entities/operation/api/watermarkImage";
import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import {
  defineOperation,
  type OperationDrafts,
  type OperationFormProps,
  type OperationSampleProps,
} from "@/features/operations/defineOperation";
import { hasControlChars } from "@/features/operations/forms/captionHelpers";
import {
  WATERMARK_IMAGE_SCALES,
  WATERMARK_MARGIN_SCALE,
  WATERMARK_TEXT_SCALES,
} from "@/shared/constants";
import { iconGrid2x2, iconImage, iconUpload, iconX } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import type {
  GalleryItem,
  WatermarkJobSettings,
  WatermarkOpacity,
  WatermarkPosition,
  WatermarkSizeName,
} from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { Checkbox } from "@/shared/ui/Checkbox";
import { Field, TextInput } from "@/shared/ui/Field";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { SegmentedControl, type SegmentOption } from "@/shared/ui/SegmentedControl";
import { SliderField } from "@/shared/ui/SliderField";

const WATERMARK_SIZE_OPTIONS: readonly SegmentOption<WatermarkSizeName>[] = [
  { value: "small", label: "Small" },
  { value: "medium", label: "Medium" },
  { value: "large", label: "Large" },
];

/** The nine places in reading order, as the picker lays them out. */
const WATERMARK_PLACES: Record<Exclude<WatermarkPosition, "tiled">, string> = {
  top_left: "Top left",
  top_center: "Top center",
  top_right: "Top right",
  center_left: "Center left",
  center: "Center",
  center_right: "Center right",
  bottom_left: "Bottom left",
  bottom_center: "Bottom center",
  bottom_right: "Bottom right",
};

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
        <SliderField
          label="Opacity"
          min={25}
          max={100}
          step={25}
          value={opacity}
          format={(percent) => `${percent}%`}
          disabled={disabled}
          onChange={(percent) => onChangeOpacity(percent as WatermarkOpacity)}
        />
      </div>

      <div className="job-wm-place__pos">
        <div className="job-wm-pos9" role="radiogroup" aria-label="Position">
          {(Object.keys(WATERMARK_PLACES) as (keyof typeof WATERMARK_PLACES)[]).map((place) => (
            <button
              key={place}
              type="button"
              role="radio"
              aria-checked={position === place}
              aria-label={WATERMARK_PLACES[place]}
              disabled={disabled}
              className="job-wm-pos9__cell"
              onClick={() => onChangePosition(place)}
            />
          ))}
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
        <small className="job-wm-place__label">
          {position === "tiled" ? "Tiled" : WATERMARK_PLACES[position]}
        </small>
      </div>
    </div>
  );
}

export function WatermarkForm({
  value,
  onChange,
  disabled,
  context,
}: OperationFormProps<"watermark">) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  const storedImage = context.watermarkStoredImage;
  const pickedPng = context.pickedPng;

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
    context.onPickPng(file);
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
                      onClick={context.onClearPickedPng}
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
  value: OperationDrafts["watermark"];
  imageUrl: string | null;
}) {
  const thumb = optionalThumbnailUrl(
    item.file.path,
    480,
    mediaCacheKey(item.file.modified_at, item.file.size),
  );
  const showText = value.text_enabled && Boolean(value.text.trim());
  const showImage = value.image_enabled && Boolean(imageUrl);
  return (
    <div className="job-wm-box" style={{ "--wm-margin": WATERMARK_MARGIN_SCALE } as CSSProperties}>
      <img
        src={thumb}
        alt={item.file.name}
        style={{
          aspectRatio:
            item.file.width && item.file.height ? item.file.width / item.file.height : undefined,
        }}
      />
      {showImage && imageUrl && (
        <div
          className={classNames(
            "job-wm-layer",
            "job-wm-layer--image",
            `job-wm-layer--${value.image_position}`,
          )}
          style={
            {
              "--wm-size": WATERMARK_IMAGE_SCALES[value.image_size],
              "--wm-op": value.image_opacity / 100,
            } as CSSProperties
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
              "--wm-size": WATERMARK_TEXT_SCALES[value.size],
              "--wm-op": value.opacity / 100,
            } as CSSProperties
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
  context,
  plan,
}: OperationSampleProps<"watermark">) {
  if (plan.actionCount === 0) return null;
  const images = activeItems.filter((item) => item.file.media_type === "image");
  const wide =
    images.find(
      (item) => item.file.width && item.file.height && item.file.width / item.file.height > 1.15,
    ) ?? images[0];
  const tall = images.find(
    (item) =>
      item.file.path !== wide?.file.path &&
      item.file.width &&
      item.file.height &&
      item.file.width / item.file.height < 0.9,
  );
  const storedImage = context.watermarkStoredImage;
  const imageUrl = context.pickedPng
    ? context.pickedPng.url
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
          <p className="job-sample-note">Sizes follow each picture, so portraits match.</p>
        </div>
      )}
    </>
  );
}

const DEFAULT_WATERMARK = emptyAutomationSettings("").watermark;

export const watermarkOperation = defineOperation({
  id: "watermark",
  description: "Writes marked copies into watermarked/. The sources stay as they are.",
  Form: WatermarkForm,
  Sample: WatermarkSample,

  toDraft(saved): WatermarkJobSettings {
    return { ...DEFAULT_WATERMARK, ...saved };
  },

  fromRun(settings): WatermarkJobSettings {
    return { ...DEFAULT_WATERMARK, ...settings };
  },

  problem(draft, context): string | null {
    if (!draft.text_enabled && !draft.image_enabled) return "Turn on the text or the image.";
    if (draft.text_enabled) {
      if (!draft.text.trim()) return "Enter the watermark text.";
      if (hasControlChars(draft.text)) return "Watermark text cannot contain control characters.";
    }
    if (draft.image_enabled && context.watermarkImageReady === false) {
      return "Choose a PNG for the watermark.";
    }
    return null;
  },

  toSettings(draft): WatermarkJobSettings {
    return { ...draft, text: draft.text.trim() };
  },

  toStep(draft): WatermarkJobSettings {
    return { ...draft };
  },
});
