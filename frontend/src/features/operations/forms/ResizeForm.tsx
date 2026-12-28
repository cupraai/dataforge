import { useId, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { fittedSize, type FitSize } from "@/entities/edit/sizeFit";
import { megapixels } from "@/entities/edit/sliderUnits";
import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import { operationSampleQueryOptions } from "@/entities/operation/operationCatalog";
import {
  defineOperation,
  type OperationFormProps,
  type OperationSampleProps,
} from "@/features/operations/defineOperation";
import { hasAnyExtension } from "@/features/operations/forms/editingHelpers";
import { JobBeforeAfterTable } from "@/features/operations/sheet/JobSheetPrimitives";
import {
  MAX_RESIZE_MEGAPIXELS,
  MAX_RESIZE_MULTIPLE,
  VIDEO_EDIT_EXTENSIONS,
  VIDEO_FRAME_RATES,
} from "@/shared/constants";
import type {
  GalleryItem,
  ResizeMode,
  ResizeRunSettings,
  ResizeSource,
  VideoFrameRate,
} from "@/shared/types";
import { Checkbox } from "@/shared/ui/Checkbox";
import { Field } from "@/shared/ui/Field";
import { SegmentedControl, type SegmentOption } from "@/shared/ui/SegmentedControl";
import { Select } from "@/shared/ui/Select";
import { SliderField } from "@/shared/ui/SliderField";

const RESIZE_MODE_OPTIONS: readonly SegmentOption<ResizeMode>[] = [
  { value: "larger", label: "Only larger" },
  { value: "smaller", label: "Only smaller" },
  { value: "both", label: "Both" },
];

// `sample_resize` inspects originals only, so a fixed valid payload avoids slider refetches.
const RESIZE_SAMPLE_SETTINGS: ResizeRunSettings = {
  megapixels: 1,
  multiple: 16,
  mode: "larger",
  frame_rate: null,
  reset_size: false,
};

function resizeFrame(
  item: GalleryItem,
  sources: Readonly<Record<string, ResizeSource>> | undefined,
): FitSize | null {
  const { width, height } = sources?.[item.file.path] ?? item.file;
  return width && height ? { width, height } : null;
}

export function ResizeForm({ value, onChange, disabled }: OperationFormProps<"resize">) {
  const modeLabelId = useId();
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

      <SliderField
        label="Megapixels"
        min={0.25}
        max={sliderMax}
        step={0.05}
        rest={1}
        value={value.megapixels}
        {...megapixels}
        disabled={locked}
        onChange={(size) => onChange({ megapixels: size })}
      />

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
  context,
  plan,
}: OperationSampleProps<"resize">) {
  const hasEdited =
    activeItems.some((item) => item.edit.has_backup) ||
    (context.scopedItems ?? context.folderItems).some((item) => item.edit.has_backup);
  const sampleQuery = useQuery({
    ...operationSampleQueryOptions(
      "resize",
      context.folderPath,
      RESIZE_SAMPLE_SETTINGS,
      context.paths,
    ),
    enabled: !value.reset_size && hasEdited && Boolean(context.folderPath),
  });

  if (value.reset_size || plan.actionCount === 0) return null;
  const sources = sampleQuery.data?.sources;
  const fit = { megapixels: value.megapixels, multiple: value.multiple, mode: value.mode };
  const rows = activeItems
    .flatMap((item) => {
      const frame = resizeFrame(item, sources);
      return frame ? [{ item, frame }] : [];
    })
    .slice(0, 6)
    .map(({ item, frame }) => {
      const isVideo = hasAnyExtension(item.file.name, VIDEO_EDIT_EXTENSIONS);
      const target = fittedSize(frame, fit, isVideo) ?? frame;
      return {
        key: item.file.path,
        before: (
          <>
            <span>{item.file.name}</span>
            <span className="job-ba__sub">
              {`${frame.width} × ${frame.height}${sources?.[item.file.path] ? ", original" : ""}`}
            </span>
          </>
        ),
        after: `${target.width} × ${target.height}`,
      };
    });
  if (rows.length === 0) return null;
  return <JobBeforeAfterTable rows={rows} headers={["From", "To"]} />;
}

const DEFAULT_RESIZE = emptyAutomationSettings("").resize;

function validMegapixels(value: number): boolean {
  return Number.isFinite(value) && value > 0 && value <= MAX_RESIZE_MEGAPIXELS;
}

function validMultiple(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= MAX_RESIZE_MULTIPLE;
}

function resizeProblem(draft: ResizeRunSettings): string | null {
  if (draft.reset_size) return null;
  if (!validMegapixels(draft.megapixels)) {
    return `Megapixels must be above 0 and at most ${MAX_RESIZE_MEGAPIXELS}.`;
  }
  if (!validMultiple(draft.multiple)) {
    return `The pixel multiple must be a whole number from 1 to ${MAX_RESIZE_MULTIPLE}.`;
  }
  return null;
}

export const resizeOperation = defineOperation({
  id: "resize",
  description: "Fits pictures and videos to a megapixel size on a pixel grid.",
  Form: ResizeForm,
  Sample: ResizeSample,

  toDraft(saved): ResizeRunSettings {
    return {
      ...DEFAULT_RESIZE,
      ...saved,
      frame_rate: saved.frame_rate ?? null,
      reset_size: false,
    };
  },

  fromRun(settings): ResizeRunSettings {
    return {
      ...DEFAULT_RESIZE,
      frame_rate: null,
      reset_size: false,
      ...settings,
    };
  },

  problem: resizeProblem,
  blocksPlan: (draft) => !draft.reset_size && resizeProblem(draft) !== null,

  toSettings(draft, context): ResizeRunSettings {
    if (draft.reset_size) {
      const remembered = context.saved?.resize;
      return {
        megapixels:
          remembered?.megapixels ??
          (validMegapixels(draft.megapixels) ? draft.megapixels : DEFAULT_RESIZE.megapixels),
        multiple:
          remembered?.multiple ??
          (validMultiple(draft.multiple) ? draft.multiple : DEFAULT_RESIZE.multiple),
        mode: remembered?.mode ?? draft.mode,
        frame_rate: remembered?.frame_rate ?? draft.frame_rate ?? null,
        reset_size: true,
      };
    }
    return { ...draft, reset_size: false };
  },

  toStep(draft): ResizeRunSettings {
    return { ...draft };
  },
});
