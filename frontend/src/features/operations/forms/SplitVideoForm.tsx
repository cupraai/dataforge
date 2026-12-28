import { useId } from "react";
import type { OperationFormProps } from "@/features/operations/defineOperation";
import {
  MAX_SPLIT_CLIP_SECONDS,
  MIN_SPLIT_CLIP_SECONDS,
  VIDEO_FRAME_RATES,
} from "@/shared/constants";
import type { SceneSensitivity, SplitVideoMode, VideoFrameRate } from "@/shared/types";
import { Field } from "@/shared/ui/Field";
import { NumberField } from "@/shared/ui/NumberField";
import { SegmentedControl, type SegmentOption } from "@/shared/ui/SegmentedControl";
import { Select } from "@/shared/ui/Select";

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

export function SplitVideoForm({ value, onChange, disabled }: OperationFormProps<"split_video">) {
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
