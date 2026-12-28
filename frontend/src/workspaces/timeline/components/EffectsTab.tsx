import { LookGrid } from "@/entities/edit/ui/EffectTools";
import type { ColorSample } from "@/entities/edit/useColorSample";
import { percent } from "@/entities/edit/sliderUnits";
import type { Clip } from "@/workspaces/timeline/lib/timeline";
import { InspectorSlider, Section, type ClipEdit } from "./InspectorParts";

/** One look over the whole clip, chosen from pictures of what each does to it. */
export function EffectsTab({
  clip,
  sample,
  onEdit,
}: {
  clip: Clip;
  sample: ColorSample;
  onEdit: ClipEdit;
}) {
  const effect = clip.effect ?? null;
  return (
    <Section title="Look">
      <LookGrid
        effect={effect}
        sample={sample}
        onChange={(next) => onEdit({ effect: next }, true)}
      />
      {effect && (
        <InspectorSlider
          label="Strength"
          name="Look strength"
          value={effect.strength}
          resting={1}
          min={0}
          max={1}
          step={0.01}
          unit={percent}
          onChange={(strength, final) => onEdit({ effect: { ...effect, strength } }, final)}
        />
      )}
    </Section>
  );
}
