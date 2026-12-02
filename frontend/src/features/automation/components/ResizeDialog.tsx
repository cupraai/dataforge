import { Field, TextInput } from "@/shared/ui/Field";
import { jobTypeIconFor } from "@/features/jobs/lib/jobMeta";
import { Checkbox } from "@/shared/ui/Checkbox";
import { GuardedDialog } from "@/shared/ui/GuardedDialog";
import { useId, useState } from "react";
import type { JobSettingsByType } from "@/features/automation/preferences/automationPreferences";
import { MAX_RESIZE_MEGAPIXELS, MAX_RESIZE_MULTIPLE } from "@/shared/constants";
import { fittedSize } from "@/shared/lib/sizeFit";
import {
  frameRateChoice,
  frameRateFromChoice,
  frameRateOptions,
  type FrameRateChoice,
} from "@/shared/lib/frameRate";
import type { ResizeMode, ResizeRunSettings } from "@/shared/types";
import { DialogActions } from "@/shared/ui/Dialog";
import { DialogSelect, type DialogSelectOption } from "@/shared/ui/DialogSelect";
import type { DialogScopeInfo } from "@/shared/ui/DialogScope";

/** Large enough that the budget, not the source, decides every example. */
const EXAMPLE_SOURCES = [
  { label: "16:9", width: 7680, height: 4320 },
  { label: "4:3", width: 8192, height: 6144 },
  { label: "1:1", width: 8192, height: 8192 },
] as const;

const FRAME_RATE_OPTIONS = frameRateOptions("Keep each video's rate");

const MODE_OPTIONS: ReadonlyArray<DialogSelectOption<ResizeMode>> = [
  { value: "larger", title: "Only larger media" },
  { value: "smaller", title: "Only smaller media" },
  { value: "both", title: "Both larger and smaller media" },
];

const MODE_DESCRIPTIONS: Record<ResizeMode, string> = {
  larger:
    "Shrinks each image and MP4 above about this many megapixels to that size at its own aspect ratio. Smaller files are only trimmed to the pixel grid.",
  smaller:
    "Enlarges each image and MP4 below about this many megapixels to that size at its own aspect ratio. Larger files are only trimmed to the pixel grid.",
  both: "Scales each image and MP4 up or down to about this many megapixels at its own aspect ratio, with both sides on the pixel grid.",
};

interface ResizeDialogProps {
  scope: DialogScopeInfo;
  /** A workflow step's settings also carry the start-only choices, which then win. */
  initialSettings: JobSettingsByType["resize"] & Partial<Pick<ResizeRunSettings, "reset_size">>;
  busy?: boolean;
  /** Replaces the start label, as when the dialog edits a workflow step instead. */
  confirmLabel?: string;
  onConfirm: (settings: ResizeRunSettings) => void;
  onCancel: () => void;
}

function parseMegapixels(value: string): number | null {
  const parsed = Number(value.trim());
  return value.trim() && parsed > 0 && parsed <= MAX_RESIZE_MEGAPIXELS ? parsed : null;
}

function parseMultiple(value: string): number | null {
  const parsed = Number(value.trim());
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= MAX_RESIZE_MULTIPLE ? parsed : null;
}

export function ResizeDialog({
  scope,
  initialSettings,
  busy = false,
  confirmLabel,
  onConfirm,
  onCancel,
}: ResizeDialogProps) {
  // Held as text so a field can be emptied mid-edit instead of snapping back.
  const [megapixels, setMegapixels] = useState(String(initialSettings.megapixels));
  const [multiple, setMultiple] = useState(String(initialSettings.multiple));
  const [mode, setMode] = useState<ResizeMode>(initialSettings.mode);
  const [error, setError] = useState<string | null>(null);
  // Never restored: discarding earlier sizing is destructive, so it is re-chosen every run.
  const [reset, setReset] = useState(initialSettings.reset_size ?? false);
  const [frameRate, setFrameRate] = useState<FrameRateChoice>(
    frameRateChoice(initialSettings.frame_rate),
  );
  const errorId = useId();

  const parsedMegapixels = parseMegapixels(megapixels);
  const parsedMultiple = parseMultiple(multiple);
  const examples =
    parsedMegapixels !== null && parsedMultiple !== null
      ? EXAMPLE_SOURCES.flatMap((source) => {
          // "both": every example is what a file the chosen mode scales comes out at.
          const size = fittedSize(source, {
            megapixels: parsedMegapixels,
            multiple: parsedMultiple,
            mode: "both",
          });
          return [{ label: source.label, size: size ? `${size.width} × ${size.height}` : "-" }];
        })
      : EXAMPLE_SOURCES.flatMap((source) => [{ label: source.label, size: "-" }]);

  const handleConfirm = () => {
    if (busy) return;

    // The fields are ignored on a reset, so the remembered settings travel unchanged.
    if (reset) {
      setError(null);
      onConfirm({
        megapixels: initialSettings.megapixels,
        multiple: initialSettings.multiple,
        mode: initialSettings.mode,
        reset_size: true,
        frame_rate: initialSettings.frame_rate ?? null,
      });
      return;
    }
    if (parsedMegapixels === null) {
      setError(`Megapixels must be above 0 and at most ${MAX_RESIZE_MEGAPIXELS}.`);
      return;
    }
    if (parsedMultiple === null) {
      setError(`The pixel multiple must be a whole number from 1 to ${MAX_RESIZE_MULTIPLE}.`);
      return;
    }

    setError(null);
    onConfirm({
      megapixels: parsedMegapixels,
      multiple: parsedMultiple,
      mode,
      reset_size: false,
      frame_rate: frameRateFromChoice(frameRate),
    });
  };

  return (
    <GuardedDialog
      unsavedChanges={
        megapixels !== String(initialSettings.megapixels) ||
        multiple !== String(initialSettings.multiple) ||
        mode !== initialSettings.mode ||
        frameRate !== frameRateChoice(initialSettings.frame_rate) ||
        reset
      }
      scope={scope}
      icon={jobTypeIconFor("resize")}
      title={reset ? "Reset size?" : "Resize media?"}
      description={
        reset ? (
          <>Resets the size of each image and video. All other edits are kept.</>
        ) : (
          <>
            {MODE_DESCRIPTIONS[mode]} The few pixels left over are trimmed from the center. Each
            original is stored so the editor can revert it.
          </>
        )
      }
      panelClassName="resize-dialog"
      busy={busy}
      onConfirm={handleConfirm}
      onClose={onCancel}
      describedById={error ? errorId : undefined}
      footer={
        <DialogActions
          confirmLabel={confirmLabel ?? (reset ? "Reset size" : "Resize")}
          busyLabel="Starting..."
          onCancel={onCancel}
        />
      }
    >
      <div className="field">
        <div className="field-row">
          <Field label="Megapixels">
            {(control) => (
              <TextInput
                {...control}
                type="number"
                className="resize-dialog__number"
                value={megapixels}
                min={0.1}
                max={MAX_RESIZE_MEGAPIXELS}
                step={0.1}
                onChange={(event) => {
                  setMegapixels(event.target.value);
                  setError(null);
                }}
                autoComplete="off"
                disabled={busy || reset}
              />
            )}
          </Field>
          <Field label="Multiple of (px)">
            {(control) => (
              <TextInput
                {...control}
                type="number"
                className="resize-dialog__number"
                value={multiple}
                min={1}
                max={MAX_RESIZE_MULTIPLE}
                step={1}
                onChange={(event) => {
                  setMultiple(event.target.value);
                  setError(null);
                }}
                autoComplete="off"
                disabled={busy || reset}
              />
            )}
          </Field>
        </div>
        <dl className="resize-dialog__examples" aria-label="Example sizes">
          {examples.map((example) => (
            <div key={example.label} className="resize-dialog__example">
              <dt className="resize-dialog__example-aspect">{example.label}</dt>
              <dd className="resize-dialog__example-size">{example.size}</dd>
            </div>
          ))}
        </dl>
        {error && (
          <p id={errorId} className="dialog__error" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="field">
        <div className="field-row">
          <DialogSelect
            label="Resize"
            value={mode}
            options={MODE_OPTIONS}
            disabled={busy || reset}
            onChange={setMode}
          />
          <DialogSelect
            label="Video frame rate"
            value={frameRate}
            options={FRAME_RATE_OPTIONS}
            disabled={busy || reset}
            onChange={setFrameRate}
          />
        </div>
      </div>
      <Checkbox
        label="Reset size to the original"
        checked={reset}
        disabled={busy}
        onChange={(checked) => {
          setReset(checked);
          setError(null);
        }}
        hint="Clears earlier resizes and manual scaling without applying the budget. Crops, masks, frame rates and all other edits are kept."
      />
    </GuardedDialog>
  );
}
