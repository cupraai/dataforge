import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useColorSample } from "@/entities/edit/useColorSample";
import type { VideoEdit } from "@/features/editing/video/useVideoEdit";
import { changedAdjustCount, formatEffect, isAdjustIdentity } from "@/entities/edit/colorAdjust";
import { isIdentityCrop } from "@/shared/geometry/crop";
import { steppedFrameTime } from "@/shared/geometry/frameGrid";
import {
  MIN_TRIM_SECONDS,
  TRAINER_FRAME_PRESETS,
  TRIM_LENGTH_PRESETS,
  evenTrunc,
  formatVolume,
  hasTrimLength,
  scaleForLongSide,
  scaleForTargetHeight,
  scaleForTargetWidth,
  secondsForFrameCount,
  trimForLength,
  trimLengthHint,
  volumePercent,
} from "@/features/editing/video/videoEdit";
import { VIDEO_FRAME_RATES } from "@/shared/constants";
import {
  iconCamera,
  iconChevronLeft,
  iconChevronRight,
  iconCrop,
  iconGauge,
  iconOpacity,
  iconPause,
  iconPlay,
  iconScissors,
  iconSliders,
  iconSwatchBook,
  iconVolume2,
  iconVolumeX,
} from "@/shared/icons";
import {
  formatDimensions,
  formatDurationPrecise,
  formatMegapixelsPrecise,
} from "@/shared/lib/format";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import type { VideoFrameRate } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { Checkbox } from "@/shared/ui/Checkbox";
import { IconButton } from "@/shared/ui/IconButton";
import { NumberField } from "@/shared/ui/NumberField";
import { SegmentedControl, type SegmentOption } from "@/shared/ui/SegmentedControl";
import { AdjustTools } from "@/entities/edit/ui/AdjustTools";
import {
  ApplyProgress,
  CropAndSizeTools,
  EditorField,
  EditorSliderRow,
  MaskTools,
  OutputNote,
  OutputSummary,
  SpeedControls,
} from "@/entities/edit/ui/EditPanelParts";
import { EditorPlaybackTime } from "./EditorPlaybackTime";
import {
  EditorWorkspace,
  type EditorChangeChip,
  type EditorRailTool,
} from "@/features/editing/EditorWorkspace";
import { EffectTools } from "@/entities/edit/ui/EffectTools";
import { VideoEditTimeline, type TrimFramesSource } from "./VideoEditTimeline";

type ToolId = "trim" | "crop" | "color" | "effects" | "masks" | "speed" | "volume";

const TOOLS: ReadonlyArray<EditorRailTool<ToolId>> = [
  { id: "trim", railLabel: "Trim", title: "Trim", icon: iconScissors },
  { id: "crop", railLabel: "Crop", title: "Crop and size", icon: iconCrop },
  { id: "color", railLabel: "Color", title: "Color", icon: iconSliders },
  { id: "effects", railLabel: "Effects", title: "Effects", icon: iconSwatchBook },
  { id: "masks", railLabel: "Masks", title: "Masks", icon: iconOpacity },
  { id: "speed", railLabel: "Speed", title: "Speed", icon: iconGauge },
  { id: "volume", railLabel: "Volume", title: "Volume", icon: iconVolume2 },
];

const FRAME_RATE_OPTIONS: ReadonlyArray<SegmentOption<VideoFrameRate | "source">> = [
  { value: "source", label: "Keep" },
  ...VIDEO_FRAME_RATES.map((rate) => ({ value: rate, label: String(rate) })),
];

interface VideoEditPanelProps {
  edit: VideoEdit;
  busy: boolean;
  onRevertRequested: () => void;
  fileName?: string;
  stage?: ReactNode;
  /** The untouched clip, for the frames in the trim bar. */
  frames?: TrimFramesSource;
  comparing?: boolean;
  onCompareChange?: (comparing: boolean) => void;
  onClose?: () => void;
  /** Saves the current video frame as a JPG next to the clip. */
  onSaveFrame?: () => void;
  savingFrame?: boolean;
}

export function VideoEditPanel({
  edit,
  busy,
  onRevertRequested,
  fileName,
  stage,
  frames,
  comparing = false,
  onCompareChange,
  onClose,
  onSaveFrame,
  savingFrame = false,
}: VideoEditPanelProps) {
  const [activeTool, setActiveTool] = useState<ToolId>("trim");
  const lastAudibleVolumeRef = useRef(1);

  const locked = !edit.ready || busy || edit.applying;
  const source = useMemo(
    () => ({ width: edit.sourceWidth, height: edit.sourceHeight }),
    [edit.sourceHeight, edit.sourceWidth],
  );

  const trimmed = edit.draft.trimStart > 0 || (edit.ready && edit.draft.trimEnd < edit.duration);
  const cropped = !isIdentityCrop(edit.draft.crop);
  const resized = edit.draft.fit !== null || Math.abs(edit.draft.scale - 1) > 1e-6;
  const adjustCount = changedAdjustCount(edit.draft.adjust);

  const modified: Record<ToolId, boolean> = {
    trim: trimmed,
    crop: cropped || resized,
    color: !isAdjustIdentity(edit.draft.adjust),
    effects: Boolean(edit.draft.effect),
    masks: edit.draft.masks.length > 0,
    speed: edit.draft.speed !== 1 || edit.draft.frameRate !== null,
    volume: edit.draft.volume !== 1,
  };

  const { setCropActive, setMaskActive } = edit;
  const { setActive: setAdjustActive, setComparing: setAdjustComparing } = edit.adjust;

  useEffect(() => {
    setCropActive(activeTool === "crop");
    setMaskActive(activeTool === "masks");
    setAdjustActive(activeTool === "color");
  }, [activeTool, setAdjustActive, setCropActive, setMaskActive]);

  const sample = useColorSample({
    videoRef: edit.activeMediaRef,
    active: edit.ready && (activeTool === "color" || activeTool === "effects"),
  });

  const handleCompareChange = useCallback(
    (next: boolean) => {
      onCompareChange?.(next);
      setAdjustComparing(next);
    },
    [onCompareChange, setAdjustComparing],
  );

  const stepFrame = (direction: -1 | 1) => {
    // Read before the pause: `playheadTime` still stands where playback started.
    const now = edit.activeMediaRef.current?.currentTime ?? edit.playheadTime;
    if (edit.playing) edit.togglePlay();
    edit.seekTo(steppedFrameTime(now, direction, edit.frameDuration, edit.duration));
  };

  const chips = useMemo<EditorChangeChip<ToolId>[]>(() => {
    const list: EditorChangeChip<ToolId>[] = [];
    if (trimmed) {
      list.push({
        key: "trim",
        label: "Trim",
        tool: "trim",
        onRemove: () => {
          if (edit.resetTrim) edit.resetTrim();
          else {
            edit.setTrimStart(0);
            edit.setTrimEnd(edit.duration);
          }
        },
      });
    }
    if (cropped) {
      list.push({
        key: "crop",
        label: "Crop",
        tool: "crop",
        onRemove: () => {
          if (edit.resetCrop) edit.resetCrop();
          else edit.selectAspect("original");
        },
      });
    }
    if (resized) {
      const sizeLabel = edit.draft.fit
        ? `${edit.draft.fit.megapixels.toFixed(2)} MP`
        : `Scale ${Math.round(edit.draft.scale * 100)}%`;
      list.push({
        key: "size",
        label: sizeLabel,
        tool: "crop",
        onRemove: () => edit.setScale(1),
      });
    }
    if (adjustCount > 0) {
      list.push({
        key: "color",
        label: `Color, ${adjustCount}`,
        tool: "color",
        onRemove: edit.adjust.reset,
      });
    }
    if (edit.draft.effect) {
      list.push({
        key: "effects",
        label: formatEffect(edit.draft.effect),
        tool: "effects",
        onRemove: () => edit.setEffect(null),
      });
    }
    if (edit.draft.masks.length > 0) {
      const n = edit.draft.masks.length;
      list.push({
        key: "masks",
        label: n === 1 ? "1 mask" : `${n} masks`,
        tool: "masks",
        onRemove: edit.clearMasks,
      });
    }
    if (edit.draft.speed !== 1) {
      list.push({
        key: "speed",
        label: `Speed ${edit.draft.speed}×`,
        tool: "speed",
        onRemove: () => edit.setSpeed(1),
      });
    }
    if (edit.draft.frameRate !== null) {
      list.push({
        key: "fps",
        label: `${edit.draft.frameRate} fps`,
        tool: "speed",
        onRemove: () => edit.setFrameRate(null),
      });
    }
    if (edit.draft.volume !== 1) {
      list.push({
        key: "volume",
        label: edit.draft.volume === 0 ? "Muted" : `Volume ${formatVolume(edit.draft.volume)}`,
        tool: "volume",
        onRemove: () => edit.setVolume(1),
      });
    }
    return list;
  }, [adjustCount, cropped, edit, resized, trimmed]);

  const anyChanged = Object.values(modified).some(Boolean);
  const clipFrames =
    edit.ready && edit.frameDuration > 0 ? Math.round(edit.duration / edit.frameDuration) : null;

  const timeline = (
    <VideoEditTimeline
      duration={edit.duration}
      trimStart={edit.draft.trimStart}
      trimEnd={edit.draft.trimEnd}
      speed={edit.draft.speed}
      frameDuration={edit.frameDuration}
      playheadTime={edit.playheadTime}
      playheadRef={edit.playheadRef}
      playing={edit.playing}
      muted={edit.muted}
      ready={edit.ready}
      disabled={busy || edit.applying}
      hideControls={Boolean(stage)}
      variant={stage ? "bar" : "default"}
      frames={frames}
      onTrimStartChange={edit.setTrimStart}
      onTrimEndChange={edit.setTrimEnd}
      onSeek={edit.seekTo}
      onTogglePlay={edit.togglePlay}
      onToggleMuted={edit.toggleMuted}
    />
  );

  const stageLeftControls = (
    <>
      <IconButton
        icon={edit.playing ? iconPause : iconPlay}
        label={edit.playing ? "Pause preview" : "Play preview"}
        tooltip={edit.playing ? "Pause" : "Play"}
        variant="ghost"
        disabled={locked}
        onClick={edit.togglePlay}
      />
      <IconButton
        icon={iconChevronLeft}
        label="Previous frame"
        tooltip="Previous frame"
        variant="ghost"
        disabled={locked}
        onClick={() => stepFrame(-1)}
      />
      <IconButton
        icon={iconChevronRight}
        label="Next frame"
        tooltip="Next frame"
        variant="ghost"
        disabled={locked}
        onClick={() => stepFrame(1)}
      />
      <IconButton
        icon={edit.muted ? iconVolumeX : iconVolume2}
        label={edit.muted ? "Unmute preview" : "Mute preview"}
        tooltip={edit.muted ? "Unmute preview" : "Mute preview"}
        variant="ghost"
        onClick={edit.toggleMuted}
      />
      {edit.ready ? (
        <EditorPlaybackTime
          mediaRef={edit.activeMediaRef}
          playing={edit.playing}
          playheadTime={edit.playheadTime}
          speed={edit.draft.speed}
          frameDuration={edit.frameDuration}
        />
      ) : (
        <span className="editor__time">--</span>
      )}
    </>
  );

  return (
    <EditorWorkspace
      label="Video editing"
      fileName={fileName}
      tools={TOOLS}
      activeTool={activeTool}
      onSelectTool={setActiveTool}
      modified={modified}
      locked={locked}
      stage={stage}
      stageFooter={stage ? timeline : undefined}
      stageLeftControls={stageLeftControls}
      canUndo={edit.canUndo}
      canRedo={edit.canRedo}
      onUndo={edit.undoDraft}
      onRedo={edit.redoDraft}
      comparing={comparing}
      compareDisabled={!anyChanged}
      onCompareChange={handleCompareChange}
      output={
        edit.ready ? (
          <>
            <OutputSummary
              from={formatDimensions(edit.sourceWidth, edit.sourceHeight)}
              to={formatDimensions(edit.outputWidth, edit.outputHeight)}
              detail={formatMegapixelsPrecise(edit.outputWidth, edit.outputHeight)}
            />
            <OutputSummary
              from={formatDurationPrecise(edit.duration)}
              to={formatDurationPrecise(edit.outputSeconds)}
            />
          </>
        ) : (
          <OutputNote>The timeline loads with the video.</OutputNote>
        )
      }
      chips={chips}
      hasBackup={edit.hasBackup}
      dirty={edit.dirty}
      pending={edit.pending}
      applying={edit.applying}
      applyingNode={
        <ApplyProgress
          label="Rendering"
          render={{ progress: edit.progress, onCancel: edit.cancel }}
        />
      }
      onApply={edit.apply}
      onRevertRequested={onRevertRequested}
      onClose={onClose}
      onResetDraft={edit.resetDraft}
    >
      {!stage && timeline}

      {activeTool === "trim" && (
        <>
          <div className="editor-cols">
            <NumberField
              label="Start"
              name="Trim start time"
              unit="s"
              min={0}
              max={Math.max(0, edit.draft.trimEnd - MIN_TRIM_SECONDS)}
              step={0.01}
              nudge={0.1}
              digits={2}
              value={edit.ready ? edit.draft.trimStart : 0}
              disabled={locked}
              onChange={(value) => edit.setTrimStart(value ?? 0)}
            />
            <NumberField
              label="End"
              name="Trim end time"
              unit="s"
              min={edit.draft.trimStart + MIN_TRIM_SECONDS}
              max={edit.ready ? edit.duration : 0}
              step={0.01}
              nudge={0.1}
              digits={2}
              value={edit.ready ? edit.draft.trimEnd : 0}
              disabled={locked}
              onChange={(value) => edit.setTrimEnd(value ?? edit.duration)}
            />
          </div>

          <div className="editor-row">
            <Button disabled={locked} onClick={edit.setTrimStartAtPlayhead}>
              Start here
            </Button>
            <Button disabled={locked} onClick={edit.setTrimEndAtPlayhead}>
              End here
            </Button>
          </div>

          <EditorField
            label="Keep this many seconds"
            hint={
              edit.ready ? trimLengthHint(edit.draft, edit.duration, edit.frameDuration) : undefined
            }
          >
            <div className="editor-opts" role="group" aria-label="Length">
              {TRIM_LENGTH_PRESETS.map((seconds) => {
                const fits = Boolean(
                  trimForLength(seconds, edit.draft, edit.duration, edit.frameDuration),
                );
                const selected = hasTrimLength(seconds, edit.draft, edit.frameDuration);
                return (
                  <button
                    key={seconds}
                    type="button"
                    className="editor-opts__btn"
                    aria-pressed={selected}
                    disabled={locked || !fits}
                    onClick={() => edit.setTrimLength(seconds)}
                  >
                    {seconds} s
                  </button>
                );
              })}
            </div>
          </EditorField>

          <EditorField
            label="Keep this many frames"
            hint={
              clipFrames !== null
                ? `Counts that trainers expect. This clip has ${clipFrames}.`
                : "Counts that trainers expect."
            }
          >
            <div className="editor-opts" role="group" aria-label="Frames">
              {TRAINER_FRAME_PRESETS.map((frames) => {
                const seconds = secondsForFrameCount(
                  frames,
                  edit.draft.frameRate,
                  edit.frameDuration,
                );
                const fits =
                  seconds !== null &&
                  Boolean(trimForLength(seconds, edit.draft, edit.duration, edit.frameDuration));
                const selected =
                  seconds !== null && hasTrimLength(seconds, edit.draft, edit.frameDuration);
                return (
                  <button
                    key={frames}
                    type="button"
                    className="editor-opts__btn"
                    aria-pressed={selected}
                    disabled={locked || !fits}
                    onClick={() => seconds !== null && edit.setTrimLength(seconds)}
                  >
                    {frames}
                  </button>
                );
              })}
            </div>
          </EditorField>

          {onSaveFrame && (
            <Button
              icon={iconCamera}
              shortcut={SHORTCUTS.captureFrame}
              className="editor-action-start"
              busy={savingFrame}
              disabled={locked || savingFrame}
              onClick={onSaveFrame}
            >
              Save frame as JPG
            </Button>
          )}
        </>
      )}

      {activeTool === "crop" && (
        <CropAndSizeTools
          aspectId={edit.aspectId}
          crop={edit.draft.crop}
          source={source}
          ratio={edit.aspectRatio}
          step={2}
          round={evenTrunc}
          scale={edit.draft.scale}
          fit={edit.draft.fit}
          sizeIntent={edit.sizeIntent}
          outputWidth={edit.outputWidth}
          outputHeight={edit.outputHeight}
          disabled={locked}
          onSelectAspect={edit.selectAspect}
          onCrop={edit.setCrop}
          onScale={edit.setScale}
          onLongSide={
            edit.setLongSide ??
            ((pixels) => edit.setScale(scaleForLongSide(source, edit.draft.crop, pixels)))
          }
          onFit={edit.setFit}
          onOutputWidth={(width) =>
            edit.setScale(scaleForTargetWidth(source, edit.draft.crop, width))
          }
          onOutputHeight={(height) =>
            edit.setScale(scaleForTargetHeight(source, edit.draft.crop, height))
          }
        />
      )}

      {activeTool === "color" && (
        <AdjustTools
          controls={edit.adjust}
          effect={edit.draft.effect}
          samplePixels={sample.pixels}
          disabled={locked}
        />
      )}

      {activeTool === "effects" && (
        <EffectTools
          effect={edit.draft.effect}
          sample={sample}
          disabled={locked}
          onChange={edit.setEffect}
        />
      )}

      {activeTool === "masks" && (
        <MaskTools masks={edit} regions={edit.draft.masks} disabled={locked} />
      )}

      {activeTool === "speed" && (
        <>
          <SpeedControls value={edit.draft.speed} disabled={locked} onChange={edit.setSpeed} />
          <EditorField label="Frame rate">
            <SegmentedControl
              label="Frame rate"
              stretch
              value={edit.draft.frameRate ?? "source"}
              options={FRAME_RATE_OPTIONS}
              disabled={locked}
              onChange={(rate) => edit.setFrameRate(rate === "source" ? null : rate)}
            />
          </EditorField>
          <p className="editor-hint">
            {edit.draft.frameRate !== null
              ? `Saves ${Math.round(edit.outputSeconds * edit.draft.frameRate)} frames at ${edit.draft.frameRate} fps; the preview plays the source's rate.`
              : "The sound keeps its pitch."}
          </p>
        </>
      )}

      {activeTool === "volume" && (
        <>
          <EditorSliderRow
            label="Volume"
            min={0}
            max={200}
            step={5}
            origin={100}
            value={Math.round(edit.draft.volume * 100)}
            unit={volumePercent}
            disabled={locked}
            onChange={(percent) => {
              const next = percent / 100;
              if (next > 0) lastAudibleVolumeRef.current = next;
              edit.setVolume(next);
            }}
          />
          <Checkbox
            variant="switch"
            label="Mute"
            hint="Saves the clip without sound."
            checked={edit.draft.volume === 0}
            disabled={locked}
            onChange={(muted) => {
              if (muted && edit.draft.volume > 0) {
                lastAudibleVolumeRef.current = edit.draft.volume;
              }
              edit.setVolume(muted ? 0 : lastAudibleVolumeRef.current || 1);
            }}
          />
        </>
      )}
    </EditorWorkspace>
  );
}
