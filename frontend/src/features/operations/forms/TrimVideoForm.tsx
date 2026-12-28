import { useId } from "react";
import { DEFAULT_TRIM_LENGTH_SECONDS } from "@/entities/operation/automationPreferences";
import type {
  OperationFormProps,
  OperationSampleProps,
} from "@/features/operations/defineOperation";
import { MAX_TRIM_LENGTH_SECONDS, MIN_TRIM_LENGTH_SECONDS } from "@/shared/constants";
import type { TrimVideoKeep } from "@/shared/types";
import { Checkbox } from "@/shared/ui/Checkbox";
import { NumberField } from "@/shared/ui/NumberField";
import { SegmentedControl, type SegmentOption } from "@/shared/ui/SegmentedControl";

const TRIM_KEEP_OPTIONS: readonly SegmentOption<TrimVideoKeep>[] = [
  { value: "start", label: "Start" },
  { value: "middle", label: "Middle" },
  { value: "end", label: "End" },
];

export function TrimVideoForm({ value, onChange, disabled }: OperationFormProps<"trim_video">) {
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
        onChange={(max_seconds) =>
          onChange({ max_seconds: max_seconds ?? DEFAULT_TRIM_LENGTH_SECONDS })
        }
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

export function TrimVideoSample({ activeItems, value, plan }: OperationSampleProps<"trim_video">) {
  if (value.reset_trim || plan.actionCount === 0) return null;
  const videos = activeItems
    .filter((item) => (item.file.duration ?? 0) > value.max_seconds)
    .slice(0, 6);
  if (videos.length === 0) return null;

  return (
    <div className="job-cuts">
      {videos.map((item) => {
        const dur = item.file.duration ?? value.max_seconds;
        const pct = Math.min(100, Math.max(4, (value.max_seconds / dur) * 100));
        const left =
          value.keep === "start" ? 0 : value.keep === "end" ? 100 - pct : (100 - pct) / 2;
        return (
          <div key={item.file.path} className="job-cut">
            <b className="job-cut__name">{item.file.name}</b>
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
