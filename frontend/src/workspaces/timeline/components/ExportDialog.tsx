import { formatTimecode } from "@/entities/edit/timecode";
import { useEffect, useRef, useState } from "react";
import { estimateExportBytes } from "@/workspaces/timeline/lib/composition";
import { exportSize, projectOrientation } from "@/workspaces/timeline/lib/rules";
import type { PreviewEngine } from "@/workspaces/timeline/lib/previewEngine";
import { RESOLUTION_PRESETS } from "@/workspaces/timeline/lib/projectFormat";
import {
  projectDuration,
  sourceById,
  type Project,
  type TimeRange,
} from "@/workspaces/timeline/lib/timeline";
import {
  VIDEO_PROJECT_EXPORT_EXTENSION,
  VIDEO_PROJECT_LOUDNESS_TARGET_LUFS,
  VIDEO_PROJECT_RANGE_EXPORT_TAG,
  VIDEO_PROJECT_TRUE_PEAK_CEILING_DB,
} from "@/shared/constants";
import { iconTriangleAlert } from "@/shared/icons";
import { formatFileSize } from "@/shared/lib/format";
import { matchesShortcut, SHORTCUTS } from "@/shared/lib/shortcuts";
import type {
  AudioLevel,
  VideoProjectExportSettings,
  VideoProjectExportSpan,
  VideoProjectOrientation,
  VideoProjectQuality,
  VideoProjectSizePreset,
} from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { Checkbox } from "@/shared/ui/Checkbox";
import { DialogActions } from "@/shared/ui/Dialog";
import { DialogSelect } from "@/shared/ui/DialogSelect";
import { Field, FieldGroup, TextInput } from "@/shared/ui/Field";
import { GuardedDialog } from "@/shared/ui/GuardedDialog";
import { Icon } from "@/shared/ui/Icon";
import { RadioTileGroup } from "@/shared/ui/RadioTileGroup";
import { SegmentedControl } from "@/shared/ui/SegmentedControl";

/** What part of the timeline to render: all of it, the marked range, or the selected clips. */
type ExportExtent = "whole" | "range" | "selection";

interface ExportDialogProps {
  project: Project;
  engine: PreviewEngine;
  /** The range marked on the timeline, offered as a part to export. */
  range: TimeRange | null;
  /** From the start of the earliest selected clip to the end of the latest one. */
  selectionSpan: TimeRange | null;
  busy: boolean;
  error: string | null;
  /** Files on the timeline that are missing or changed; the export waits for them. */
  unsettled: number;
  /** Whether the initial source is known to have a caption; omitted means unknown. */
  initialHasCaption?: boolean;
  onFiles: () => void;
  /** ``span`` is null for the whole timeline. */
  onExport: (settings: VideoProjectExportSettings, span: VideoProjectExportSpan | null) => void;
  onCancel: () => void;
}

const AUDIO_LEVELS: readonly { value: AudioLevel; label: string; hint: string }[] = [
  {
    value: "limit",
    label: "Limit peaks",
    hint:
      `Holds peaks at ${VIDEO_PROJECT_TRUE_PEAK_CEILING_DB} dB, so loud clips together cannot ` +
      "distort.",
  },
  {
    value: "normalize",
    label: "Normalize",
    hint:
      `Brings the whole mix to ${VIDEO_PROJECT_LOUDNESS_TARGET_LUFS} LUFS, the level most ` +
      "players use, then limits peaks.",
  },
  {
    value: "unchanged",
    label: "As mixed",
    hint: "Leaves the sound as it is. A loud mix can distort.",
  },
];

const QUALITIES: readonly { value: VideoProjectQuality; title: string }[] = [
  { value: "standard", title: "Standard" },
  { value: "high", title: "High" },
  { value: "small", title: "Small file" },
];

const SHAPES: readonly { value: VideoProjectOrientation; label: string }[] = [
  { value: "landscape", label: "Wide" },
  { value: "portrait", label: "Tall" },
  { value: "square", label: "Square" },
];

const UNSAFE_IN_NAMES = /[<>:"/\\|?*]/g;

/** What the server calls an export nobody named: like its project, a part with a tag. */
function defaultName(project: Project, part: boolean): string {
  const stem = project.name.replace(UNSAFE_IN_NAMES, "-").trim() || "video";
  return part ? `${stem}${VIDEO_PROJECT_RANGE_EXPORT_TAG}` : stem;
}

export function ExportDialog({
  project,
  engine,
  range,
  selectionSpan,
  busy,
  error,
  unsettled,
  initialHasCaption,
  onFiles,
  onExport,
  onCancel,
}: ExportDialogProps) {
  const saved = project.export;
  // Null until typed, so the name goes on following the project and the part.
  const [typed, setTyped] = useState<string | null>(
    saved.filename ? saved.filename.replace(/\.mp4$/i, "") : null,
  );
  const marked = range && range.end - range.start > 0 ? range : null;
  const spans: Record<ExportExtent, TimeRange | null> = {
    whole: null,
    range: marked,
    selection: selectionSpan,
  };
  const nameRef = useRef<HTMLInputElement>(null);
  const [extent, setExtent] = useState<ExportExtent>("whole");
  const [size, setSize] = useState<VideoProjectSizePreset>(saved.size);
  const savedOrientation = saved.orientation ?? projectOrientation(project.width, project.height);
  const [orientation, setOrientation] = useState<VideoProjectOrientation>(savedOrientation);
  const [quality, setQuality] = useState<VideoProjectQuality>(saved.quality);
  const [copyCaption, setCopyCaption] = useState(saved.copy_caption);
  const [audioLevel, setAudioLevel] = useState<AudioLevel>(saved.audio_level);

  const canCopyCaption = initialHasCaption !== false;
  const span = spans[extent];
  const settings: VideoProjectExportSettings = {
    filename: typed?.trim() ?? "",
    size,
    orientation,
    quality,
    copy_caption: canCopyCaption && copyCaption,
    audio_level: audioLevel,
  };
  const frame = exportSize(project, settings);
  const total = projectDuration(project);
  const duration = span ? Math.max(0, Math.min(span.end, total) - span.start) : total;
  const sizeOf = (choice: VideoProjectQuality) =>
    total > 0
      ? formatFileSize(
          (estimateExportBytes(project, { ...settings, quality: choice }) * duration) / total,
        )
      : "";
  const canExport = !busy && unsettled === 0 && duration > 0;
  const submit = () => {
    if (canExport) onExport(settings, span && { start: span.start, end: span.end });
  };
  const initial = sourceById(project, project.initial_source_id);

  return (
    <GuardedDialog
      confirmDisabled={!canExport}
      unsavedChanges={
        (typed ?? "") !== saved.filename.replace(/\.mp4$/i, "") ||
        extent !== "whole" ||
        size !== saved.size ||
        orientation !== savedOrientation ||
        quality !== saved.quality ||
        copyCaption !== saved.copy_caption ||
        audioLevel !== saved.audio_level
      }
      title="Export"
      role="dialog"
      panelClassName="video-export-dialog"
      busy={busy}
      initialFocusRef={nameRef}
      onConfirm={submit}
      onClose={onCancel}
      footer={
        <>
          <span className="dialog__footnote" aria-live="polite">
            MP4, {frame.width} × {frame.height}, {Number(project.frame_rate.toFixed(3))} fps,{" "}
            {formatTimecode(duration, project.frame_rate)}, about {sizeOf(quality)}
          </span>
          <DialogActions
            confirmLabel="Export"
            confirmShortcut={SHORTCUTS.runJob}
            busyLabel="Starting..."
            onCancel={onCancel}
          />
        </>
      }
    >
      <div
        className="video-export-dialog__body"
        role="presentation"
        // A plain Enter belongs to the menu or button that has the focus, this one does not.
        onKeyDown={(event) => {
          if (!matchesShortcut(event.nativeEvent, SHORTCUTS.runJob)) return;
          event.preventDefault();
          submit();
        }}
      >
        <ExportPicture project={project} engine={engine} frame={frame} />
        <div className="video-export-dialog__form">
          {unsettled > 0 && (
            <div className="video-export-dialog__wait" role="alert">
              <Icon icon={iconTriangleAlert} />
              <p>
                <strong>
                  {unsettled === 1 ? "1 file is" : `${unsettled} files are`} missing or changed.
                </strong>{" "}
                Export waits until each one is settled. Nothing is replaced on its own.
              </p>
              <Button size="sm" onClick={onFiles}>
                Find
              </Button>
            </div>
          )}
          <Field
            label="File name"
            hint="Saved in this folder. If the name is taken, it gets a number."
          >
            {(control) => (
              <TextInput
                {...control}
                ref={nameRef}
                value={typed ?? defaultName(project, span !== null)}
                maxLength={200}
                end={VIDEO_PROJECT_EXPORT_EXTENSION}
                onChange={(event) => setTyped(event.target.value)}
                disabled={busy}
              />
            )}
          </Field>
          <FieldGroup label="Part">
            <SegmentedControl
              label="Part"
              stretch
              disabled={busy}
              value={extent}
              options={[
                { value: "whole", label: "Everything" },
                { value: "range", label: "Marked range", disabled: !marked },
                { value: "selection", label: "Selected clips", disabled: !selectionSpan },
              ]}
              onChange={setExtent}
            />
            {span && (
              <p className="field__hint">
                {formatTimecode(span.start, project.frame_rate)} to{" "}
                {formatTimecode(span.end, project.frame_rate)}. A part is saved without the project
                beside it, and without a caption.
              </p>
            )}
          </FieldGroup>
          <div className="video-export-dialog__pair">
            <DialogSelect
              label="Size"
              value={size}
              disabled={busy}
              onChange={setSize}
              options={(["source", ...RESOLUTION_PRESETS] as const).map((key) => {
                const option = exportSize(project, { ...settings, size: key });
                return {
                  value: key,
                  title: `${key === "source" ? "Like the project" : key} (${option.width} × ${option.height})`,
                };
              })}
            />
            <FieldGroup label="Shape">
              <SegmentedControl
                label="Shape"
                stretch
                disabled={busy}
                value={orientation}
                options={SHAPES}
                onChange={setOrientation}
              />
            </FieldGroup>
          </div>
          <RadioTileGroup
            label="Quality"
            value={quality}
            disabled={busy}
            onChange={setQuality}
            options={QUALITIES.map((option) => ({
              ...option,
              description: `About ${sizeOf(option.value)}`,
            }))}
          />
          <FieldGroup label="Sound">
            <SegmentedControl
              label="Sound"
              stretch
              disabled={busy}
              value={audioLevel}
              options={AUDIO_LEVELS.map(({ value, label }) => ({ value, label }))}
              onChange={setAudioLevel}
            />
            <p className="field__hint">
              {AUDIO_LEVELS.find(({ value }) => value === audioLevel)?.hint}
            </p>
          </FieldGroup>
          {initial && (
            <Checkbox
              label={`Take over the caption of ${initial.name}`}
              hint={
                canCopyCaption
                  ? "The video the project was started from"
                  : `${initial.name} has no caption to copy.`
              }
              checked={copyCaption && canCopyCaption && !span}
              disabled={busy || span !== null || !canCopyCaption}
              onChange={setCopyCaption}
            />
          )}
          {error && <p className="dialog__error">{error}</p>}
        </div>
      </div>
    </GuardedDialog>
  );
}

/** The frame at the playhead in the shape it will have, bars and all. */
function ExportPicture({
  project,
  engine,
  frame,
}: {
  project: Project;
  engine: PreviewEngine;
  frame: { width: number; height: number };
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const draw = () => {
      const canvas = canvasRef.current;
      const { picture } = engine;
      if (!canvas || !picture) return;
      canvas.width = picture.width;
      canvas.height = picture.height;
      canvas.getContext("2d")?.drawImage(picture, 0, 0);
    };
    draw();
    return engine.subscribeDraw(draw);
  }, [engine]);
  const shape = frame.width / frame.height;
  const sameShape = Math.abs(shape - project.width / project.height) < 0.01;
  return (
    <figure className="video-export-dialog__picture">
      <div
        className="video-export-dialog__frame"
        style={{ aspectRatio: shape, [shape >= 1 ? "width" : "height"]: "100%" }}
      >
        <canvas ref={canvasRef} aria-label="The frame at the playhead" />
      </div>
      <figcaption>
        {frame.width} × {frame.height}
        {!sameShape && <span>The whole picture, with bars</span>}
      </figcaption>
    </figure>
  );
}
