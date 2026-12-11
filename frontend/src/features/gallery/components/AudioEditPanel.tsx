import { useTabList } from "@/shared/hooks/useTabList";
import { Button } from "@/shared/ui/Button";
import { useState } from "react";
import {
  AUDIO_HIGH_CUT_MAX_HZ,
  AUDIO_HIGH_CUT_MIN_HZ,
  AUDIO_LOW_CUT_MAX_HZ,
  AUDIO_EQ_MAX_DB,
  AUDIO_PITCH_MAX_SEMITONES,
} from "@/shared/constants";
import {
  FADE_CURVES,
  formatDecibels,
  formatHertz,
  formatHighCut,
  highCutDial,
  highCutFromDial,
  isEqIdentity,
  lowCutFromDial,
} from "@/shared/lib/audioEffects";
import {
  AUDIO_LEVELS,
  AUDIO_TRIM_STEP,
  AUDIO_VOLUME_PRESETS,
  FADE_PRESETS,
  formatFade,
  formatPitch,
} from "@/features/gallery/lib/audioEdit";
import {
  SPEED_PRESETS,
  TRIM_LENGTH_PRESETS,
  formatSpeed,
  formatVolume,
  hasTrimLength,
  trimForLength,
} from "@/features/gallery/lib/videoEdit";
import { formatFrameTime } from "@/features/gallery/lib/videoFrameCapture";
import {
  iconAudioLines,
  iconBroom,
  iconGauge,
  iconScissors,
  iconSlidersVertical,
  iconVolume2,
} from "@/shared/icons";
import { RulerDial } from "@/shared/ui/RulerDial";
import type { AudioEdit } from "@/features/gallery/hooks/useAudioEdit";
import type { AudioEffects } from "@/shared/types";
import {
  ApplyProgress,
  EditActions,
  OutputChange,
  OutputNote,
  OutputPart,
  PresetChoices,
  ToolGroup,
  ToolHint,
  ToolChoices,
  ToolTabs,
  type EditTool,
} from "./EditPanelParts";
import { TRIM_HINT, type ToolHintEntry } from "@/features/gallery/lib/toolHints";
import { VideoEditTimeline } from "./VideoEditTimeline";

type ToolId = "trim" | "fades" | "volume" | "speed" | "eq" | "clean";

const TOOLS: ReadonlyArray<EditTool<ToolId>> = [
  { id: "trim", label: "Trim", icon: iconScissors },
  { id: "fades", label: "Fades", icon: iconAudioLines },
  { id: "volume", label: "Volume", icon: iconVolume2 },
  { id: "speed", label: "Speed", icon: iconGauge },
  { id: "eq", label: "EQ", icon: iconSlidersVertical },
  { id: "clean", label: "Clean", icon: iconBroom },
];

const HINTS: Record<ToolId, ToolHintEntry> = {
  trim: TRIM_HINT,
  fades: { message: "Equal power sounds even; linear dips in the middle." },
  volume: { message: "Peaks are limited in the file, not in the preview." },
  speed: { message: "Speed changes the length and keeps the pitch; pitch keeps the length." },
  eq: { message: "Cuts remove rumble or hiss; the shelves and the peak lift or lower a range." },
  clean: {
    message: "Learns the noise from the file's quietest moment, then lowers it everywhere.",
  },
};

type BandId = "low_cut" | "bass" | "mid" | "treble" | "high_cut";

interface Band {
  id: BandId;
  label: string;
  /** The dial's range; a cut reads 0, off, at the end it stops cutting. */
  min: number;
  max: number;
  step: number;
  rest: number;
  format: (value: number) => string;
  /** From dial position to the stored value, and back. */
  stored: (value: number) => number;
  shown: (effects: AudioEffects) => number;
}

const gain = (id: "bass" | "mid" | "treble", label: string): Band => ({
  id,
  label,
  min: -AUDIO_EQ_MAX_DB,
  max: AUDIO_EQ_MAX_DB,
  step: 0.5,
  rest: 0,
  format: formatDecibels,
  stored: (value) => value,
  shown: (effects) => effects[id],
});

const BANDS: readonly Band[] = [
  {
    id: "low_cut",
    label: "Low cut",
    min: 0,
    max: AUDIO_LOW_CUT_MAX_HZ,
    step: 5,
    rest: 0,
    format: formatHertz,
    stored: lowCutFromDial,
    shown: (effects) => effects.low_cut,
  },
  gain("bass", "Bass"),
  gain("mid", "Mid"),
  gain("treble", "Treble"),
  {
    id: "high_cut",
    label: "High cut",
    min: AUDIO_HIGH_CUT_MIN_HZ,
    max: AUDIO_HIGH_CUT_MAX_HZ,
    step: 100,
    rest: AUDIO_HIGH_CUT_MAX_HZ,
    format: formatHighCut,
    stored: highCutFromDial,
    shown: highCutDial,
  },
];

interface AudioEditPanelProps {
  edit: AudioEdit;
  /** The original's sound for the trim track, once its length is known. */
  waveformUrl: string | undefined;
  busy: boolean;
  onRevertRequested: () => void;
}

export function AudioEditPanel({
  edit,
  waveformUrl,
  busy,
  onRevertRequested,
}: AudioEditPanelProps) {
  const [activeTool, setActiveTool] = useState<ToolId>("trim");
  const [bandId, setBandId] = useState<BandId>("low_cut");

  const { draft } = edit;
  const levelHint = AUDIO_LEVELS.find((level) => level.value === draft.level)?.hint;
  const locked = !edit.ready || busy || edit.applying;
  const modified: Record<ToolId, boolean> = {
    trim: draft.trimStart > 0 || (edit.ready && draft.trimEnd < edit.duration),
    fades: draft.fadeIn > 0 || draft.fadeOut > 0,
    volume: draft.volume !== 1 || draft.level !== "unchanged",
    speed: draft.speed !== 1 || draft.pitch !== 0,
    eq: !isEqIdentity(draft.effects),
    clean: draft.effects.noise_reduction > 0,
  };
  const band = BANDS.find((entry) => entry.id === bandId) ?? BANDS[0];

  const toolTabs = useTabList(
    TOOLS.map((tool) => tool.id),
    activeTool,
    setActiveTool,
  );

  return (
    <div className="edit-panel" role="group" aria-label="Audio editing">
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
        onTrimStartChange={edit.setTrimStart}
        onTrimEndChange={edit.setTrimEnd}
        onSeek={edit.seekTo}
        onTogglePlay={edit.togglePlay}
      />

      <div className="edit-panel__tabs-bar">
        <ToolTabs tabs={toolTabs} tools={TOOLS} modified={modified} disabled={locked} />
      </div>

      <div className="edit-panel__body" {...toolTabs.panelProps(activeTool)}>
        <div className="edit-panel__tool-controls">
          {activeTool === "trim" && (
            <>
              <ToolGroup label="Trim points" className="edit-panel__tool-actions">
                <Button disabled={locked} onClick={edit.setTrimStartAtPlayhead} size="sm">
                  Set in
                </Button>
                <Button disabled={locked} onClick={edit.setTrimEndAtPlayhead} size="sm">
                  Set out
                </Button>
              </ToolGroup>
              <ToolChoices
                label="Length"
                value={
                  TRIM_LENGTH_PRESETS.find((seconds) =>
                    hasTrimLength(seconds, draft, AUDIO_TRIM_STEP),
                  ) ?? null
                }
                options={TRIM_LENGTH_PRESETS.map((seconds) => ({
                  value: seconds,
                  label: `${seconds}s`,
                  disabled: !trimForLength(seconds, draft, edit.duration, AUDIO_TRIM_STEP),
                }))}
                disabled={locked}
                onChange={edit.setTrimLength}
              />
            </>
          )}

          {activeTool === "fades" && (
            <>
              <PresetChoices
                label="Fade in"
                values={FADE_PRESETS}
                current={draft.fadeIn}
                format={formatFade}
                disabled={locked}
                onSelect={edit.setFadeIn}
              />
              <PresetChoices
                label="Fade out"
                values={FADE_PRESETS}
                current={draft.fadeOut}
                format={formatFade}
                disabled={locked}
                onSelect={edit.setFadeOut}
              />
              <ToolChoices
                label="Curve"
                value={draft.fadeCurve}
                options={FADE_CURVES}
                disabled={locked}
                onChange={edit.setFadeCurve}
              />
            </>
          )}

          {activeTool === "volume" && (
            <>
              <PresetChoices
                label="Volume"
                values={AUDIO_VOLUME_PRESETS}
                current={draft.volume}
                format={formatVolume}
                disabled={locked}
                onSelect={edit.setVolume}
              />
              <ToolChoices
                label="Level"
                value={draft.level}
                options={AUDIO_LEVELS.map((level) => ({ value: level.value, label: level.label }))}
                disabled={locked}
                onChange={edit.setLevel}
              />
            </>
          )}

          {activeTool === "speed" && (
            <>
              <PresetChoices
                label="Speed"
                values={SPEED_PRESETS}
                current={draft.speed}
                format={formatSpeed}
                disabled={locked}
                onSelect={edit.setSpeed}
              />
              <div className="edit-panel__dial">
                <RulerDial
                  label="Pitch"
                  value={draft.pitch}
                  min={-AUDIO_PITCH_MAX_SEMITONES}
                  max={AUDIO_PITCH_MAX_SEMITONES}
                  step={1}
                  format={(value) => `${formatPitch(value)} st`}
                  disabled={locked}
                  onChange={edit.setPitch}
                />
              </div>
            </>
          )}

          {activeTool === "eq" && (
            <>
              <ToolChoices
                label="Band"
                value={band.id}
                options={BANDS.map((entry) => ({ value: entry.id, label: entry.label }))}
                disabled={locked}
                onChange={setBandId}
              />
              <div className="edit-panel__dial">
                <RulerDial
                  key={band.id}
                  label={band.label}
                  value={band.shown(draft.effects)}
                  min={band.min}
                  max={band.max}
                  step={band.step}
                  rest={band.rest}
                  format={band.format}
                  disabled={locked}
                  onChange={(value) => edit.setEffects({ [band.id]: band.stored(value) })}
                />
              </div>
            </>
          )}

          {activeTool === "clean" && (
            <div className="edit-panel__dial">
              <RulerDial
                label="Noise reduction"
                value={Math.round(draft.effects.noise_reduction * 100)}
                min={0}
                max={100}
                step={1}
                format={(value) => (value === 0 ? "Off" : `${value}%`)}
                disabled={locked}
                onChange={(value) => edit.setEffects({ noise_reduction: value / 100 })}
              />
            </div>
          )}
        </div>

        <ToolHint
          tools={TOOLS}
          activeTool={activeTool}
          hint={
            activeTool === "volume"
              ? { message: levelHint ?? HINTS.volume.message }
              : HINTS[activeTool]
          }
        />
      </div>

      <div className="edit-panel__footer">
        <p className="edit-panel__output">
          {edit.ready ? (
            <>
              <OutputChange
                icon={iconScissors}
                label="Length"
                from={formatFrameTime(edit.duration)}
                to={formatFrameTime(edit.outputSeconds)}
              />
              {modified.volume && draft.volume !== 1 && (
                <OutputPart icon={iconVolume2}>Volume {formatVolume(draft.volume)}</OutputPart>
              )}
              {draft.level === "normalize" && (
                <OutputPart icon={iconVolume2}>
                  {edit.measuring ? "Measuring loudness..." : "Normalized"}
                </OutputPart>
              )}
              {draft.level === "limit" && <OutputPart icon={iconVolume2}>Peaks limited</OutputPart>}
              {draft.pitch !== 0 && (
                <OutputPart icon={iconGauge}>Pitch {formatPitch(draft.pitch)}</OutputPart>
              )}
              {modified.eq && <OutputPart icon={iconSlidersVertical}>EQ</OutputPart>}
              {modified.clean && <OutputPart icon={iconBroom}>Noise reduced</OutputPart>}
              {edit.preparingPreview && <OutputNote>Preparing preview...</OutputNote>}
              {edit.previewError && <OutputNote>Preview failed: {edit.previewError}</OutputNote>}
              {edit.previewLimited && (modified.eq || draft.volume > 1) && (
                <OutputNote>No live preview in this browser</OutputNote>
              )}
            </>
          ) : (
            <OutputNote>The timeline loads with the sound.</OutputNote>
          )}
        </p>

        {edit.applying ? (
          <ApplyProgress
            label="Rendering"
            render={{ progress: edit.progress, onCancel: edit.cancel }}
          />
        ) : (
          <EditActions edit={edit} disabled={locked} onRevertRequested={onRevertRequested} />
        )}
      </div>
    </div>
  );
}
