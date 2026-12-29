import { useMemo, useState, type ReactNode } from "react";
import type { AudioEdit } from "@/features/editing/audio/useAudioEdit";
import {
  AUDIO_LEVELS,
  AUDIO_TRIM_STEP,
  formatPitch,
  semitones,
} from "@/features/editing/audio/audioEdit";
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
import type { ValueUnit } from "@/shared/lib/numberText";
import {
  AUDIO_EQ_MAX_DB,
  AUDIO_HIGH_CUT_MAX_HZ,
  AUDIO_HIGH_CUT_MIN_HZ,
  AUDIO_LOW_CUT_MAX_HZ,
  AUDIO_PITCH_MAX_SEMITONES,
} from "@/shared/constants";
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
import {
  FADE_CURVES,
  highCutDial,
  highCutFromDial,
  isEqIdentity,
  lowCutFromDial,
} from "@/entities/edit/audioEffects";
import { decibels, highCut, lowCut, seconds, wholeStrength } from "@/entities/edit/sliderUnits";
import { Button } from "@/shared/ui/Button";
import { IconButton } from "@/shared/ui/IconButton";
import { NumberField } from "@/shared/ui/NumberField";
import { SegmentedControl } from "@/shared/ui/SegmentedControl";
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

/** Fades move in tenths, so a second decimal would always be zero. */
const FADE_SECONDS: ValueUnit = {
  format: (value) => `${value.toFixed(1)} s`,
  parse: seconds.parse,
};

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

  const levelHint = AUDIO_LEVELS.find((level) => level.value === draft.level)?.hint;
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
        <>
          <EditorSliderRow
            label="Fade in"
            min={0}
            max={maxFade}
            step={0.1}
            origin={0}
            value={Math.min(draft.fadeIn, maxFade)}
            unit={FADE_SECONDS}
            disabled={locked}
            onChange={edit.setFadeIn}
          />
          <EditorSliderRow
            label="Fade out"
            min={0}
            max={maxFade}
            step={0.1}
            origin={0}
            value={Math.min(draft.fadeOut, maxFade)}
            unit={FADE_SECONDS}
            disabled={locked}
            onChange={edit.setFadeOut}
          />
          <EditorField
            label="Curve"
            hint={draft.fadeCurve === "equal_power" ? "Sounds even." : "Dips in the middle."}
          >
            <SegmentedControl
              label="Curve"
              stretch
              value={draft.fadeCurve}
              options={FADE_CURVES}
              disabled={locked}
              onChange={edit.setFadeCurve}
            />
          </EditorField>
        </>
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
          <EditorField label="Level" hint={levelHint}>
            <SegmentedControl
              label="Level"
              stretch
              value={draft.level}
              options={AUDIO_LEVELS.map((level) => ({
                value: level.value,
                label: level.label === "Unchanged" ? "As is" : level.label,
              }))}
              disabled={locked}
              onChange={edit.setLevel}
            />
          </EditorField>
        </>
      )}

      {activeTool === "speed" && (
        <>
          <SpeedControls value={draft.speed} disabled={locked} onChange={edit.setSpeed} />
          <EditorSliderRow
            label="Pitch"
            min={-AUDIO_PITCH_MAX_SEMITONES}
            max={AUDIO_PITCH_MAX_SEMITONES}
            step={1}
            origin={0}
            value={draft.pitch}
            unit={semitones}
            disabled={locked}
            onChange={edit.setPitch}
          />
          <p className="editor-hint">Speed keeps the pitch, and pitch keeps the length.</p>
        </>
      )}

      {activeTool === "eq" && (
        <>
          <EditorSliderRow
            label="Low cut"
            min={0}
            max={AUDIO_LOW_CUT_MAX_HZ}
            step={5}
            origin={0}
            value={draft.effects.low_cut}
            unit={lowCut}
            disabled={locked}
            onChange={(value) => edit.setEffects({ low_cut: lowCutFromDial(value) })}
          />
          <EditorSliderRow
            label="High cut"
            min={AUDIO_HIGH_CUT_MIN_HZ}
            max={AUDIO_HIGH_CUT_MAX_HZ}
            step={100}
            origin={AUDIO_HIGH_CUT_MAX_HZ}
            value={highCutDial(draft.effects)}
            unit={highCut}
            disabled={locked}
            onChange={(value) => edit.setEffects({ high_cut: highCutFromDial(value) })}
          />
          <EditorSliderRow
            label="Bass"
            min={-AUDIO_EQ_MAX_DB}
            max={AUDIO_EQ_MAX_DB}
            step={0.5}
            origin={0}
            value={draft.effects.bass}
            unit={decibels}
            disabled={locked}
            onChange={(bass) => edit.setEffects({ bass })}
          />
          <EditorSliderRow
            label="Mid"
            min={-AUDIO_EQ_MAX_DB}
            max={AUDIO_EQ_MAX_DB}
            step={0.5}
            origin={0}
            value={draft.effects.mid}
            unit={decibels}
            disabled={locked}
            onChange={(mid) => edit.setEffects({ mid })}
          />
          <EditorSliderRow
            label="Treble"
            min={-AUDIO_EQ_MAX_DB}
            max={AUDIO_EQ_MAX_DB}
            step={0.5}
            origin={0}
            value={draft.effects.treble}
            unit={decibels}
            disabled={locked}
            onChange={(treble) => edit.setEffects({ treble })}
          />
        </>
      )}

      {activeTool === "clean" && (
        <>
          <EditorSliderRow
            label="Noise reduction"
            min={0}
            max={100}
            step={1}
            origin={0}
            value={Math.round(draft.effects.noise_reduction * 100)}
            unit={wholeStrength}
            disabled={locked}
            onChange={(value) => edit.setEffects({ noise_reduction: value / 100 })}
          />
          <p className="editor-hint">
            Learns the noise from the file&apos;s quietest moment, then lowers it everywhere.
          </p>
        </>
      )}
    </EditorWorkspace>
  );
}
