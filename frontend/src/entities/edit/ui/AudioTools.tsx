import {
  AUDIO_LEVELS,
  FADE_CURVES,
  highCutDial,
  highCutFromDial,
  isEqIdentity,
  lowCutFromDial,
} from "@/entities/edit/audioEffects";
import {
  decibels,
  fadeSeconds,
  highCut,
  lowCut,
  semitones,
  wholeStrength,
} from "@/entities/edit/sliderUnits";
import { EditorField, EditorSliderRow } from "@/entities/edit/ui/EditPanelParts";
import { EqCurve } from "@/entities/edit/ui/EqCurve";
import {
  AUDIO_EQ_MAX_DB,
  AUDIO_HIGH_CUT_MAX_HZ,
  AUDIO_HIGH_CUT_MIN_HZ,
  AUDIO_LOW_CUT_MAX_HZ,
  AUDIO_PITCH_MAX_SEMITONES,
} from "@/shared/constants";
import type { AudioEffects, AudioLevel, VideoProjectFadeCurve } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { SegmentedControl } from "@/shared/ui/SegmentedControl";

/** Level segmented control shared by the audio and video quick editors. */
export function AudioLevelControl({
  value,
  disabled,
  onChange,
}: {
  value: AudioLevel;
  disabled: boolean;
  onChange: (level: AudioLevel) => void;
}) {
  const hint = AUDIO_LEVELS.find((entry) => entry.value === value)?.hint;
  return (
    <EditorField label="Level" hint={hint}>
      <SegmentedControl
        label="Level"
        stretch
        value={value}
        options={AUDIO_LEVELS.map((entry) => ({
          value: entry.value,
          label: entry.label,
        }))}
        disabled={disabled}
        onChange={onChange}
      />
    </EditorField>
  );
}

/** Fade in, fade out, and fade curve controls shared by the audio and video quick editors. */
export function AudioFadeControls({
  fadeIn,
  fadeOut,
  fadeCurve,
  maxFade,
  disabled,
  onFadeInChange,
  onFadeOutChange,
  onFadeCurveChange,
}: {
  fadeIn: number;
  fadeOut: number;
  fadeCurve: VideoProjectFadeCurve;
  maxFade: number;
  disabled: boolean;
  onFadeInChange: (seconds: number) => void;
  onFadeOutChange: (seconds: number) => void;
  onFadeCurveChange: (curve: VideoProjectFadeCurve) => void;
}) {
  return (
    <>
      <EditorSliderRow
        label="Fade in"
        min={0}
        max={maxFade}
        step={0.1}
        origin={0}
        value={Math.min(fadeIn, maxFade)}
        unit={fadeSeconds}
        disabled={disabled}
        onChange={onFadeInChange}
      />
      <EditorSliderRow
        label="Fade out"
        min={0}
        max={maxFade}
        step={0.1}
        origin={0}
        value={Math.min(fadeOut, maxFade)}
        unit={fadeSeconds}
        disabled={disabled}
        onChange={onFadeOutChange}
      />
      <EditorField
        label="Curve"
        hint={fadeCurve === "equal_power" ? "Sounds even." : "Dips in the middle."}
      >
        <SegmentedControl
          label="Curve"
          stretch
          value={fadeCurve}
          options={FADE_CURVES}
          disabled={disabled}
          onChange={onFadeCurveChange}
        />
      </EditorField>
    </>
  );
}

/** Equalizer curve and 5-band sliders shared by the audio and video quick editors. */
export function AudioEqControls({
  effects,
  disabled,
  showHeader = false,
  onChange,
  onReset,
}: {
  effects: AudioEffects;
  disabled: boolean;
  showHeader?: boolean;
  onChange: (change: Partial<AudioEffects>) => void;
  onReset?: () => void;
}) {
  const unchanged = isEqIdentity(effects);
  return (
    <>
      {showHeader && (
        <div className="editor-section-head">
          <span className="editor-field__label">Equalizer</span>
          {onReset && (
            <Button size="xs" variant="text" disabled={disabled || unchanged} onClick={onReset}>
              Reset
            </Button>
          )}
        </div>
      )}
      <EqCurve effects={effects} />
      <EditorSliderRow
        label="Low cut"
        min={0}
        max={AUDIO_LOW_CUT_MAX_HZ}
        step={5}
        origin={0}
        value={effects.low_cut}
        unit={lowCut}
        disabled={disabled}
        onChange={(value) => onChange({ low_cut: lowCutFromDial(value) })}
      />
      <EditorSliderRow
        label="High cut"
        min={AUDIO_HIGH_CUT_MIN_HZ}
        max={AUDIO_HIGH_CUT_MAX_HZ}
        step={100}
        origin={AUDIO_HIGH_CUT_MAX_HZ}
        value={highCutDial(effects)}
        unit={highCut}
        disabled={disabled}
        onChange={(value) => onChange({ high_cut: highCutFromDial(value) })}
      />
      <EditorSliderRow
        label="Bass"
        min={-AUDIO_EQ_MAX_DB}
        max={AUDIO_EQ_MAX_DB}
        step={0.5}
        origin={0}
        value={effects.bass}
        unit={decibels}
        disabled={disabled}
        onChange={(bass) => onChange({ bass })}
      />
      <EditorSliderRow
        label="Mid"
        min={-AUDIO_EQ_MAX_DB}
        max={AUDIO_EQ_MAX_DB}
        step={0.5}
        origin={0}
        value={effects.mid}
        unit={decibels}
        disabled={disabled}
        onChange={(mid) => onChange({ mid })}
      />
      <EditorSliderRow
        label="Treble"
        min={-AUDIO_EQ_MAX_DB}
        max={AUDIO_EQ_MAX_DB}
        step={0.5}
        origin={0}
        value={effects.treble}
        unit={decibels}
        disabled={disabled}
        onChange={(treble) => onChange({ treble })}
      />
    </>
  );
}

/** Noise reduction slider shared by the audio and video quick editors. */
export function AudioCleanControls({
  noiseReduction,
  disabled,
  hint = "Learns the noise from the file's quietest moment, then lowers it everywhere.",
  onChange,
}: {
  noiseReduction: number;
  disabled: boolean;
  hint?: string;
  onChange: (strength: number) => void;
}) {
  return (
    <>
      <EditorSliderRow
        label="Noise reduction"
        min={0}
        max={100}
        step={1}
        origin={0}
        value={Math.round(noiseReduction * 100)}
        unit={wholeStrength}
        disabled={disabled}
        onChange={(value) => onChange(value / 100)}
      />
      <p className="editor-hint">{hint}</p>
    </>
  );
}

/** Pitch slider in semitones shared by the audio and video quick editors. */
export function AudioPitchControl({
  value,
  disabled,
  onChange,
}: {
  value: number;
  disabled: boolean;
  onChange: (semitones: number) => void;
}) {
  return (
    <EditorSliderRow
      label="Pitch"
      min={-AUDIO_PITCH_MAX_SEMITONES}
      max={AUDIO_PITCH_MAX_SEMITONES}
      step={1}
      origin={0}
      value={value}
      unit={semitones}
      disabled={disabled}
      onChange={onChange}
    />
  );
}
