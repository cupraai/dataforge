import { isEqAnimated } from "@/features/videoEditor/lib/clipTabs";
import { eqCurve, eqPosition } from "@/features/videoEditor/lib/eqCurve";
import { effectsAt, timeOnClip } from "@/features/videoEditor/lib/keyframes";
import { decibels, highCut, lowCut, strength } from "@/features/videoEditor/lib/sliderUnits";
import type { Clip } from "@/features/videoEditor/lib/timeline";
import {
  AUDIO_EQ_MAX_DB,
  AUDIO_HIGH_CUT_MAX_HZ,
  AUDIO_HIGH_CUT_MIN_HZ,
  AUDIO_LOW_CUT_MAX_HZ,
} from "@/shared/constants";
import {
  highCutDial,
  highCutFromDial,
  isEqIdentity,
  lowCutFromDial,
  RESTING_EFFECTS,
} from "@/shared/lib/audioEffects";
import type { AudioEffects } from "@/shared/types";
import { Hint, InspectorSlider, ResetSection, Section, type ClipEdit } from "./InspectorParts";
import { KeyedSlider } from "./KeyframeControls";

const BANDS = [
  { key: "bass", label: "Bass" },
  { key: "mid", label: "Mid" },
  { key: "treble", label: "Treble" },
] as const;
const BAND_RANGE = {
  resting: 0,
  min: -AUDIO_EQ_MAX_DB,
  max: AUDIO_EQ_MAX_DB,
  step: 0.5,
  unit: decibels,
};

type EffectsEdit = (change: Partial<AudioEffects>, final: boolean) => void;

/** How one clip sounds; its three bands can change over time. */
export function SoundTab({
  clip,
  time,
  preparing,
  onEdit,
}: {
  clip: Clip;
  time: number;
  /** Its noise-reduced sound is still rendering, so the preview plays the file meanwhile. */
  preparing: boolean;
  onEdit: ClipEdit;
}) {
  const effects = clip.audio_effects;
  const change: EffectsEdit = (patch, final) =>
    onEdit({ audio_effects: { ...effects, ...patch } }, final);
  return (
    <>
      <Section
        title="Equalizer"
        end={
          <ResetSection
            label="Reset the equalizer"
            disabled={isEqIdentity(effects) && !isEqAnimated(clip)}
            onClick={() =>
              onEdit(
                {
                  audio_effects: { ...RESTING_EFFECTS, noise_reduction: effects.noise_reduction },
                  keyframes: { ...clip.keyframes, bass: [], mid: [], treble: [] },
                },
                true,
              )
            }
          />
        }
      >
        <EqCurve effects={effectsAt(clip, timeOnClip(clip, time))} />
        <LowCut effects={effects} onChange={change} />
        {BANDS.map(({ key, label }) => (
          <KeyedSlider
            key={key}
            {...BAND_RANGE}
            clip={clip}
            property={key}
            time={time}
            label={label}
            onEdit={onEdit}
          />
        ))}
        <HighCut effects={effects} onChange={change} />
      </Section>
      <CleanUp effects={effects} preparing={preparing} onChange={change} />
    </>
  );
}

/** The same settings for several clips at once; bands set their unanimated values. */
export function SharedSound({
  effects,
  mixed,
  preparing,
  onChange,
}: {
  /** The first clip's. */
  effects: AudioEffects;
  /** Whether the clips differ in one setting. */
  mixed: (key: keyof AudioEffects) => boolean;
  preparing: boolean;
  onChange: EffectsEdit;
}) {
  return (
    <>
      <Section title="Equalizer">
        <LowCut effects={effects} mixed={mixed("low_cut")} onChange={onChange} />
        {BANDS.map(({ key, label }) => (
          <InspectorSlider
            key={key}
            {...BAND_RANGE}
            label={label}
            mixed={mixed(key)}
            value={effects[key]}
            onChange={(value, final) => onChange({ [key]: value }, final)}
          />
        ))}
        <HighCut effects={effects} mixed={mixed("high_cut")} onChange={onChange} />
      </Section>
      <CleanUp
        effects={effects}
        mixed={mixed("noise_reduction")}
        preparing={preparing}
        onChange={onChange}
      />
    </>
  );
}

interface DialProps {
  effects: AudioEffects;
  mixed?: boolean;
  onChange: EffectsEdit;
}

function LowCut({ effects, mixed, onChange }: DialProps) {
  return (
    <InspectorSlider
      label="Low cut"
      mixed={mixed}
      value={effects.low_cut}
      resting={0}
      min={0}
      max={AUDIO_LOW_CUT_MAX_HZ}
      step={5}
      unit={lowCut}
      onChange={(value, final) => onChange({ low_cut: lowCutFromDial(value) }, final)}
    />
  );
}

function HighCut({ effects, mixed, onChange }: DialProps) {
  return (
    <InspectorSlider
      label="High cut"
      mixed={mixed}
      value={highCutDial(effects)}
      resting={AUDIO_HIGH_CUT_MAX_HZ}
      min={AUDIO_HIGH_CUT_MIN_HZ}
      max={AUDIO_HIGH_CUT_MAX_HZ}
      step={100}
      unit={highCut}
      onChange={(value, final) => onChange({ high_cut: highCutFromDial(value) }, final)}
    />
  );
}

function CleanUp({ effects, mixed, preparing, onChange }: DialProps & { preparing: boolean }) {
  return (
    <Section title="Clean up">
      <InspectorSlider
        label="Noise"
        name="Noise reduction"
        hint="Learns the noise from the quietest half second"
        mixed={mixed}
        value={effects.noise_reduction}
        resting={0}
        min={0}
        max={1}
        step={0.01}
        unit={strength}
        onChange={(value, final) => onChange({ noise_reduction: value }, final)}
      />
      {preparing && <Hint>Preparing noise reduction...</Hint>}
    </Section>
  );
}

const CURVE_WIDTH = 256;
const CURVE_HEIGHT = 80;
const CURVE_POINTS = 97;
/** A little more than the bands reach, so a full boost stays inside the picture. */
const CURVE_DB = AUDIO_EQ_MAX_DB + 3;
const CURVE_MARKS = [
  { hertz: 100, label: "100 Hz" },
  { hertz: 1000, label: "1 kHz" },
  { hertz: 10000, label: "10 kHz" },
] as const;

/** What the settings do to low, middle and high tones, as one line. */
function EqCurve({ effects }: { effects: AudioEffects }) {
  const middle = CURVE_HEIGHT / 2;
  const line = eqCurve(effects, CURVE_POINTS)
    .map((level, index) => {
      const x = (index / (CURVE_POINTS - 1)) * CURVE_WIDTH;
      const y = middle - (level / CURVE_DB) * middle;
      return `${x.toFixed(1)} ${Math.min(CURVE_HEIGHT + 4, Math.max(1, y)).toFixed(1)}`;
    })
    .join("L");
  const marks = CURVE_MARKS.map(({ hertz }) => `M${eqPosition(hertz) * CURVE_WIDTH} 0V80`);
  return (
    <div className="video-editor__eq" aria-hidden="true">
      <svg viewBox={`0 0 ${CURVE_WIDTH} ${CURVE_HEIGHT}`} preserveAspectRatio="none">
        <path
          className="video-editor__eq-grid"
          d={`M0 ${middle}H${CURVE_WIDTH}${marks.join("")}`}
        />
        <path className="video-editor__eq-line" d={`M${line}`} />
      </svg>
      {CURVE_MARKS.map(({ hertz, label }) => {
        const share = eqPosition(hertz) * 100;
        // The last one has no room on the far side of its line.
        const style = share > 80 ? { right: `${100 - share}%` } : { left: `${share}%` };
        return (
          <span key={hertz} style={style}>
            {label}
          </span>
        );
      })}
    </div>
  );
}
