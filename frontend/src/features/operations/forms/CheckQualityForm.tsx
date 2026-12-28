import { useId } from "react";
import type { OperationFormProps } from "@/features/operations/defineOperation";
import {
  MAX_QUALITY_CLIP_SECONDS,
  MAX_QUALITY_RESOLUTION,
  MIN_QUALITY_RESOLUTION,
  VIDEO_FRAME_RATES,
} from "@/shared/constants";
import type { VideoFrameRate } from "@/shared/types";
import { NumberField } from "@/shared/ui/NumberField";
import { SegmentedControl, type SegmentOption } from "@/shared/ui/SegmentedControl";

const FPS_OPTIONS: readonly SegmentOption<VideoFrameRate>[] = VIDEO_FRAME_RATES.map((fps) => ({
  value: fps,
  label: `${fps} fps`,
}));

export function CheckQualityForm({
  value,
  onChange,
  disabled,
}: OperationFormProps<"check_quality">) {
  const fpsLabelId = useId();
  return (
    <>
      <div className="job-form__group">
        <div className="job-form__cols">
          <NumberField
            above
            label="Image resolution"
            unit="px"
            min={MIN_QUALITY_RESOLUTION}
            max={MAX_QUALITY_RESOLUTION}
            step={64}
            value={value.resolution}
            disabled={disabled}
            onChange={(resolution) => onChange({ resolution: resolution ?? 1024 })}
          />
          <NumberField
            above
            label="Video resolution"
            unit="px"
            min={MIN_QUALITY_RESOLUTION}
            max={MAX_QUALITY_RESOLUTION}
            step={64}
            value={value.video_resolution}
            disabled={disabled}
            onChange={(video_resolution) => onChange({ video_resolution: video_resolution ?? 512 })}
          />
        </div>
        <p className="field__hint">
          The resolution you train at. AI-Toolkit never enlarges, so a smaller file trains smaller.
        </p>
      </div>

      <div className="job-form__group">
        <div className="job-form__cols">
          <NumberField
            above
            label="Shortest clip"
            unit="s"
            min={0}
            max={MAX_QUALITY_CLIP_SECONDS}
            step={0.5}
            value={value.min_seconds}
            disabled={disabled}
            onChange={(min_seconds) => onChange({ min_seconds: min_seconds ?? 0 })}
          />
          <NumberField
            above
            label="Longest clip"
            unit="s"
            min={0.5}
            max={MAX_QUALITY_CLIP_SECONDS}
            step={0.5}
            value={value.max_seconds}
            disabled={disabled}
            onChange={(max_seconds) => onChange({ max_seconds: max_seconds ?? 10 })}
          />
        </div>
        <p className="field__hint">With auto frame count each clip trains at its real length.</p>
      </div>

      <div className="field">
        <span id={fpsLabelId} className="field__label">
          Training frame rate
        </span>
        <SegmentedControl
          labelledBy={fpsLabelId}
          value={value.fps}
          options={FPS_OPTIONS}
          stretch
          disabled={disabled}
          onChange={(fps) => onChange({ fps })}
        />
      </div>
    </>
  );
}
