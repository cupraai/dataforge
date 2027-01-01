import { isEqAnimated } from "@/workspaces/timeline/lib/clipTabs";
import { EqCurve } from "@/entities/edit/ui/EqCurve";
import { effectsAt, timeOnClip } from "@/workspaces/timeline/lib/keyframes";
import { decibels, highCut, lowCut, strength } from "@/entities/edit/sliderUnits";
import type { Clip } from "@/workspaces/timeline/lib/timeline";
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
} from "@/entities/edit/audioEffects";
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
