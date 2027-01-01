import { useMemo, useState, type ReactNode } from "react";
import type { AudioEdit } from "@/features/editing/audio/useAudioEdit";
import { AUDIO_TRIM_STEP } from "@/features/editing/audio/audioEdit";
import {
  MIN_TRIM_SECONDS,
  TRIM_LENGTH_PRESETS,
  formatVolume,
  hasTrimLength,
  trimForLength,
  trimLengthHint,
  volumePercent,
} from "@/features/editing/video/videoEdit";
import { formatDurationPrecise } from "@/shared/lib/format";
import {
  iconAudioLines,
  iconBroom,
  iconGauge,
  iconPause,
  iconPlay,
  iconScissors,
  iconSlidersVertical,
  iconVolume2,
} from "@/shared/icons";
import { formatPitch, isEqIdentity } from "@/entities/edit/audioEffects";
import { Button } from "@/shared/ui/Button";
import { IconButton } from "@/shared/ui/IconButton";
import { NumberField } from "@/shared/ui/NumberField";
import {
  AudioCleanControls,
  AudioEqControls,
  AudioFadeControls,
  AudioLevelControl,
  AudioPitchControl,
} from "@/entities/edit/ui/AudioTools";
import {
  ApplyProgress,
  EditorField,
  EditorSliderRow,
  OutputNote,
  OutputSummary,
  SpeedControls,
} from "@/entities/edit/ui/EditPanelParts";
import { EditorPlaybackTime } from "@/features/editing/video/EditorPlaybackTime";
import {
  EditorWorkspace,
  type EditorChangeChip,
  type EditorRailTool,
} from "@/features/editing/EditorWorkspace";
import { VideoEditTimeline } from "@/features/editing/video/VideoEditTimeline";

type ToolId = "trim" | "fades" | "volume" | "speed" | "eq" | "clean";

const TOOLS: ReadonlyArray<EditorRailTool<ToolId>> = [
  { id: "trim", railLabel: "Trim", title: "Trim", icon: iconScissors },
  { id: "fades", railLabel: "Fades", title: "Fades", icon: iconAudioLines },
  { id: "volume", railLabel: "Volume", title: "Volume", icon: iconVolume2 },
  { id: "speed", railLabel: "Speed", title: "Speed", icon: iconGauge },
  { id: "eq", railLabel: "EQ", title: "Equalizer", icon: iconSlidersVertical },
  { id: "clean", railLabel: "Clean", title: "Noise reduction", icon: iconBroom },
];

interface AudioEditPanelProps {
  edit: AudioEdit;
  /** The original's sound for the trim track, once its length is known. */
  waveformUrl: string | undefined;
  busy: boolean;
  onRevertRequested: () => void;
  fileName?: string;
  /** Hidden `<audio>` element hosted inside the center well; omitted in compact hosts. */
  audioNode?: ReactNode;
  onClose?: () => void;
}

export function AudioEditPanel({
  edit,
  waveformUrl,
  busy,
  onRevertRequested,
  fileName,
  audioNode,
  onClose,
}: AudioEditPanelProps) {
  const [activeTool, setActiveTool] = useState<ToolId>("trim");
  const { draft } = edit;
  const locked = !edit.ready || busy || edit.applying;

  const trimmed = draft.trimStart > 0 || (edit.ready && draft.trimEnd < edit.duration);
  const faded = draft.fadeIn > 0 || draft.fadeOut > 0;
  const eqChanged = !isEqIdentity(draft.effects);
  const cleaned = draft.effects.noise_reduction > 0;

  const modified: Record<ToolId, boolean> = {
    trim: trimmed,
    fades: faded,
    volume: draft.volume !== 1 || draft.level !== "unchanged",
    speed: draft.speed !== 1 || draft.pitch !== 0,
    eq: eqChanged,
    clean: cleaned,
  };

  const maxFade = Math.max(0.5, Number(((edit.ready ? edit.duration : 2) / 2).toFixed(1)));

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
    if (faded) {
      list.push({
        key: "fades",
        label: "Fades",
        tool: "fades",
        onRemove: () => {
          if (edit.resetFades) edit.resetFades();
          else {
            edit.setFadeIn(0);
            edit.setFadeOut(0);
          }
        },
      });
    }
    if (draft.volume !== 1 || draft.level !== "unchanged") {
      const label =
        draft.level === "normalize"
          ? edit.measuring
            ? "Measuring..."
            : "Normalized"
          : draft.level === "limit" && draft.volume === 1
            ? "Peaks limited"
            : `Volume ${formatVolume(draft.volume)}`;
      list.push({
        key: "volume",
        label,
        tool: "volume",
        onRemove: () => {
          edit.setVolume(1);
          edit.setLevel("unchanged");
        },
      });
    }
    if (draft.speed !== 1) {
      list.push({
        key: "speed",
        label: `Speed ${draft.speed}×`,
        tool: "speed",
        onRemove: () => edit.setSpeed(1),
      });
    }
    if (draft.pitch !== 0) {
      list.push({
        key: "pitch",
        label: `Pitch ${formatPitch(draft.pitch)}`,
        tool: "speed",
        onRemove: () => edit.setPitch(0),
      });
    }
    if (eqChanged) {
      list.push({
        key: "eq",
        label: "EQ",
        tool: "eq",
        onRemove: () => edit.resetEq?.(),
      });
    }
    if (cleaned) {
      list.push({
        key: "clean",
        label: `Noise ${Math.round(draft.effects.noise_reduction * 100)}%`,
        tool: "clean",
        onRemove: () => edit.setEffects({ noise_reduction: 0 }),
      });
    }
    return list;
  }, [cleaned, draft, edit, eqChanged, faded, trimmed]);

  const timeline = (
    <VideoEditTimeline
      duration={edit.duration}
      trimStart={draft.trimStart}
      trimEnd={draft.trimEnd}
      speed={draft.speed}
      frameDuration={AUDIO_TRIM_STEP}
      playheadTime={edit.playheadTime}
      playheadRef={edit.playheadRef}
      playing={edit.playing}
      ready={edit.ready}
      disabled={busy || edit.applying}
      waveformUrl={waveformUrl}
      fadeIn={draft.fadeIn}
      fadeOut={draft.fadeOut}
      hideControls={Boolean(audioNode)}
      variant={audioNode ? "stage-audio" : "default"}
      onTrimStartChange={edit.setTrimStart}
      onTrimEndChange={edit.setTrimEnd}
      onSeek={edit.seekTo}
      onTogglePlay={edit.togglePlay}
    />
  );

  const stage = audioNode ? (
    <>
      {timeline}
      {audioNode}
    </>
  ) : undefined;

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
      {edit.ready ? (
        <EditorPlaybackTime
          mediaRef={edit.activeMediaRef}
          playing={edit.playing}
          playheadTime={edit.playheadTime}
          speed={draft.speed}
        />
      ) : (
        <span className="editor__time">--</span>
      )}
    </>
  );

  const previewNote = edit.preparingPreview
    ? "Preparing preview..."
    : edit.previewError
      ? `Preview failed: ${edit.previewError}`
      : edit.previewLimited && (eqChanged || draft.volume > 1)
        ? "No live preview in this browser"
        : null;

  return (
    <EditorWorkspace
      label="Audio editing"
      fileName={fileName}
      tools={TOOLS}
      activeTool={activeTool}
      onSelectTool={setActiveTool}
      modified={modified}
      locked={locked}
      stage={stage}
      stageClassName={stage ? "editor__stage-media--audio" : undefined}
      stageLeftControls={stageLeftControls}
      canUndo={edit.canUndo}
      canRedo={edit.canRedo}
      onUndo={edit.undoDraft}
      onRedo={edit.redoDraft}
      comparing={edit.comparing}
      compareDisabled={!Object.values(modified).some(Boolean)}
      onCompareChange={edit.setComparing}
      output={
        edit.ready ? (
          <>
            <OutputSummary
              from={formatDurationPrecise(edit.duration)}
              to={formatDurationPrecise(edit.outputSeconds)}
            />
            {previewNote && <OutputNote>{previewNote}</OutputNote>}
          </>
        ) : (
          <OutputNote>The timeline loads with the sound.</OutputNote>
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
              max={Math.max(0, draft.trimEnd - MIN_TRIM_SECONDS)}
              step={0.01}
              nudge={0.1}
              digits={2}
              value={edit.ready ? draft.trimStart : 0}
              disabled={locked}
              onChange={(value) => edit.setTrimStart(value ?? 0)}
            />
            <NumberField
              label="End"
              name="Trim end time"
              unit="s"
              min={draft.trimStart + MIN_TRIM_SECONDS}
              max={edit.ready ? edit.duration : 0}
              step={0.01}
              nudge={0.1}
              digits={2}
              value={edit.ready ? draft.trimEnd : 0}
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
            hint={edit.ready ? trimLengthHint(draft, edit.duration, AUDIO_TRIM_STEP) : undefined}
          >
            <div className="editor-opts" role="group" aria-label="Length">
              {TRIM_LENGTH_PRESETS.map((seconds) => {
                const fits = Boolean(trimForLength(seconds, draft, edit.duration, AUDIO_TRIM_STEP));
                const selected = hasTrimLength(seconds, draft, AUDIO_TRIM_STEP);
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
        </>
      )}

      {activeTool === "fades" && (
        <AudioFadeControls
          fadeIn={draft.fadeIn}
          fadeOut={draft.fadeOut}
          fadeCurve={draft.fadeCurve}
          maxFade={maxFade}
          disabled={locked}
          onFadeInChange={edit.setFadeIn}
          onFadeOutChange={edit.setFadeOut}
          onFadeCurveChange={edit.setFadeCurve}
        />
      )}

      {activeTool === "volume" && (
        <>
          <EditorSliderRow
            label="Volume"
            min={25}
            max={200}
            step={5}
            origin={100}
            value={Math.round(draft.volume * 100)}
            unit={volumePercent}
            disabled={locked}
            onChange={(percent) => edit.setVolume(percent / 100)}
          />
          <AudioLevelControl value={draft.level} disabled={locked} onChange={edit.setLevel} />
        </>
      )}

      {activeTool === "speed" && (
        <>
          <SpeedControls value={draft.speed} disabled={locked} onChange={edit.setSpeed} />
          <AudioPitchControl value={draft.pitch} disabled={locked} onChange={edit.setPitch} />
          <p className="editor-hint">Speed keeps the pitch, and pitch keeps the length.</p>
        </>
      )}

      {activeTool === "eq" && (
        <AudioEqControls effects={draft.effects} disabled={locked} onChange={edit.setEffects} />
      )}

      {activeTool === "clean" && (
        <AudioCleanControls
          noiseReduction={draft.effects.noise_reduction}
          disabled={locked}
          onChange={(strength) => edit.setEffects({ noise_reduction: strength })}
        />
      )}
    </EditorWorkspace>
  );
}
