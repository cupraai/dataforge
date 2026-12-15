import { useId, useState } from "react";
import { jobTypeIconFor, jobTypeLabelFor } from "@/features/jobs/lib/jobMeta";
import type { JobSettingsByType } from "@/features/automation/preferences/automationPreferences";
import {
  MAX_QUALITY_CLIP_SECONDS,
  MAX_QUALITY_RESOLUTION,
  MIN_QUALITY_RESOLUTION,
  VIDEO_FRAME_RATES,
} from "@/shared/constants";
import type { VideoFrameRate } from "@/shared/types";
import { DialogActions } from "@/shared/ui/Dialog";
import type { DialogScopeInfo } from "@/shared/ui/DialogScope";
import { DialogSelect } from "@/shared/ui/DialogSelect";
import { Field, TextInput } from "@/shared/ui/Field";
import { GuardedDialog } from "@/shared/ui/GuardedDialog";

type CheckQualitySettings = JobSettingsByType["check_quality"];

const FRAME_RATE_OPTIONS = VIDEO_FRAME_RATES.map((rate) => ({
  value: `${rate}` as const,
  title: `${rate} fps`,
}));

interface CheckQualityDialogProps {
  scope: DialogScopeInfo;
  initialSettings: CheckQualitySettings;
  busy?: boolean;
  /** Replaces the start label, as when the dialog edits a workflow step instead. */
  confirmLabel?: string;
  onConfirm: (settings: CheckQualitySettings) => void;
  onCancel: () => void;
}

function parseResolution(value: string): number | null {
  const parsed = Number(value.trim());
  return value.trim() &&
    Number.isInteger(parsed) &&
    parsed >= MIN_QUALITY_RESOLUTION &&
    parsed <= MAX_QUALITY_RESOLUTION
    ? parsed
    : null;
}

function parseSeconds(value: string): number | null {
  const parsed = Number(value.trim());
  return value.trim() &&
    Number.isFinite(parsed) &&
    parsed >= 0 &&
    parsed <= MAX_QUALITY_CLIP_SECONDS
    ? parsed
    : null;
}

/** Every value checked at once, so the first problem in reading order is the one reported. */
function validated(fields: {
  resolution: string;
  videoResolution: string;
  shortest: string;
  longest: string;
}): { settings: Omit<CheckQualitySettings, "fps"> } | { error: string } {
  const resolution = parseResolution(fields.resolution);
  const videoResolution = parseResolution(fields.videoResolution);
  const range = `from ${MIN_QUALITY_RESOLUTION} to ${MAX_QUALITY_RESOLUTION} px`;
  if (resolution === null)
    return { error: `The image resolution must be a whole number ${range}.` };
  if (videoResolution === null) {
    return { error: `The video resolution must be a whole number ${range}.` };
  }
  const shortest = parseSeconds(fields.shortest);
  const longest = parseSeconds(fields.longest);
  const seconds = `from 0 to ${MAX_QUALITY_CLIP_SECONDS} seconds`;
  if (shortest === null) return { error: `The shortest clip must be ${seconds}.` };
  if (longest === null || longest === 0) {
    return {
      error: `The longest clip must be more than 0 and up to ${MAX_QUALITY_CLIP_SECONDS} seconds.`,
    };
  }
  if (shortest > longest)
    return { error: "The shortest clip must not be longer than the longest." };
  return {
    settings: {
      resolution,
      video_resolution: videoResolution,
      min_seconds: shortest,
      max_seconds: longest,
    },
  };
}

export function CheckQualityDialog({
  scope,
  initialSettings,
  busy = false,
  confirmLabel,
  onConfirm,
  onCancel,
}: CheckQualityDialogProps) {
  // Held as text so a field can be emptied mid-edit instead of snapping back.
  const [resolution, setResolution] = useState(String(initialSettings.resolution));
  const [videoResolution, setVideoResolution] = useState(String(initialSettings.video_resolution));
  const [shortest, setShortest] = useState(String(initialSettings.min_seconds));
  const [longest, setLongest] = useState(String(initialSettings.max_seconds));
  const [fps, setFps] = useState<`${VideoFrameRate}`>(`${initialSettings.fps}`);
  const [error, setError] = useState<string | null>(null);
  const sizeHintId = useId();
  const lengthHintId = useId();
  const errorId = useId();

  const editField = (setter: (value: string) => void) => (value: string) => {
    setter(value);
    setError(null);
  };

  const handleConfirm = () => {
    if (busy) return;
    const result = validated({ resolution, videoResolution, shortest, longest });
    if ("error" in result) {
      setError(result.error);
      return;
    }
    setError(null);
    onConfirm({ ...result.settings, fps: Number(fps) as VideoFrameRate });
  };

  const unsavedChanges =
    resolution !== String(initialSettings.resolution) ||
    videoResolution !== String(initialSettings.video_resolution) ||
    shortest !== String(initialSettings.min_seconds) ||
    longest !== String(initialSettings.max_seconds) ||
    fps !== `${initialSettings.fps}`;

  const numberField = (
    label: string,
    value: string,
    setter: (value: string) => void,
    hintId: string,
    limits: { min: number; max: number; step: number },
  ) => (
    <Field label={label}>
      {(control) => (
        <TextInput
          {...control}
          aria-describedby={hintId}
          type="number"
          className="check-quality-dialog__number"
          value={value}
          min={limits.min}
          max={limits.max}
          step={limits.step}
          onChange={(event) => editField(setter)(event.target.value)}
          autoComplete="off"
          disabled={busy}
        />
      )}
    </Field>
  );

  const sizeLimits = { min: MIN_QUALITY_RESOLUTION, max: MAX_QUALITY_RESOLUTION, step: 64 };
  const lengthLimits = { min: 0, max: MAX_QUALITY_CLIP_SECONDS, step: 0.5 };

  return (
    <GuardedDialog
      unsavedChanges={unsavedChanges}
      scope={scope}
      icon={jobTypeIconFor("check_quality")}
      title={jobTypeLabelFor("check_quality")}
      description={
        <>
          Judges each image and video at the size and frame rate AI-Toolkit will train it at.
          Problems will be marked in the gallery; files are not changed.
        </>
      }
      panelClassName="check-quality-dialog"
      busy={busy}
      onConfirm={handleConfirm}
      onClose={onCancel}
      describedById={error ? errorId : undefined}
      footer={
        <DialogActions
          confirmLabel={confirmLabel ?? "Check quality"}
          busyLabel="Starting..."
          onCancel={onCancel}
        />
      }
    >
      <div className="field">
        <div className="field-row">
          {numberField("Image resolution (px)", resolution, setResolution, sizeHintId, sizeLimits)}
          {numberField(
            "Video resolution (px)",
            videoResolution,
            setVideoResolution,
            sizeHintId,
            sizeLimits,
          )}
        </div>
        <p id={sizeHintId} className="field__hint">
          The resolution you train at. AI-Toolkit never enlarges, so a smaller file trains smaller.
        </p>
      </div>

      <div className="field">
        <div className="field-row">
          {numberField("Shortest clip (s)", shortest, setShortest, lengthHintId, lengthLimits)}
          {numberField("Longest clip (s)", longest, setLongest, lengthHintId, lengthLimits)}
        </div>
        <p id={lengthHintId} className="field__hint">
          With auto frame count each clip trains at its real length.
        </p>
        {error && (
          <p id={errorId} className="dialog__error" role="alert">
            {error}
          </p>
        )}
      </div>

      <DialogSelect
        label="Training frame rate"
        value={fps}
        options={FRAME_RATE_OPTIONS}
        disabled={busy}
        onChange={setFps}
      />
    </GuardedDialog>
  );
}
