import { useMemo, useState } from "react";
import type { ColorSample } from "@/features/gallery/hooks/useColorSample";
import { ADJUST_GROUPS } from "@/features/gallery/lib/adjustGroups";
import { rescaleAuto, withoutAuto } from "@/features/gallery/lib/autoAdjust";
import {
  adjustRange,
  compileColorTransform,
  RESTING_ADJUST,
} from "@/features/gallery/lib/colorAdjust";
import { TAB_CHANGED } from "@/features/videoEditor/lib/clipTabs";
import { adjustUnit, amount } from "@/features/videoEditor/lib/sliderUnits";
import type { Clip } from "@/features/videoEditor/lib/timeline";
import { AUTO_ADJUST_DEFAULT_AMOUNT } from "@/shared/constants";
import { iconWandSparkles } from "@/shared/icons";
import { Button } from "@/shared/ui/Button";
import { ColorGraph, type ColorChannel, type ColorGraphView } from "@/shared/ui/ColorGraph";
import { Tooltip } from "@/shared/ui/Tooltip";
import { GradePresets } from "./GradePresets";
import { InspectorSlider, ResetSection, Section, type ClipEdit } from "./InspectorParts";

/** Light and color of one clip: the wand, what the settings do, saved grades, each setting. */
export function ColorTab({
  clip,
  sample,
  onEdit,
  autoPending,
  onAuto,
}: {
  clip: Clip;
  sample: ColorSample;
  onEdit: ClipEdit;
  /** Whether the wand is reading the clip's frames right now. */
  autoPending: boolean;
  onAuto: () => void;
}) {
  const auto = clip.auto_adjust ?? null;
  const [view, setView] = useState<ColorGraphView>("hist");
  const [hidden, setHidden] = useState<ColorChannel[]>([]);
  const transform = useMemo(
    () => compileColorTransform(clip.adjust, clip.effect),
    [clip.adjust, clip.effect],
  );
  return (
    <>
      <Section>
        <div className="video-editor__auto">
          <Tooltip
            content={auto ? "Take Auto away" : "Sets light and color from this clip's frames"}
          >
            <Button
              icon={iconWandSparkles}
              pressed={auto !== null}
              busy={autoPending}
              busyLabel="Reading frames..."
              onClick={() => {
                if (!auto) onAuto();
                else onEdit({ adjust: withoutAuto(clip.adjust, auto), auto_adjust: null }, true);
              }}
            >
              Auto
            </Button>
          </Tooltip>
          {auto && (
            <InspectorSlider
              label="Amount"
              name="Auto amount"
              value={auto.amount}
              resting={AUTO_ADJUST_DEFAULT_AMOUNT}
              min={0}
              max={1}
              step={0.01}
              unit={amount}
              onChange={(next, final) => {
                const rescaled = rescaleAuto(clip.adjust, auto, next);
                onEdit({ adjust: rescaled.adjust, auto_adjust: rescaled.autoAdjust }, final);
              }}
            />
          )}
          <ResetSection
            label="Reset all color"
            disabled={!TAB_CHANGED.color(clip)}
            onClick={() => onEdit({ adjust: { ...RESTING_ADJUST }, auto_adjust: null }, true)}
          />
        </div>
        <ColorGraph
          pixels={sample.pixels}
          transform={transform}
          view={view}
          onViewChange={setView}
          hiddenChannels={hidden}
          onHiddenChannelsChange={setHidden}
        />
      </Section>
      <GradePresets
        current={clip.adjust}
        sample={sample}
        onApply={(adjust) => onEdit({ adjust, auto_adjust: null }, true)}
      />
      {ADJUST_GROUPS.map(({ label, tools }) => (
        <Section
          key={label}
          title={label}
          end={
            <ResetSection
              label={`Reset ${label.toLowerCase()}`}
              disabled={tools.every(({ id }) => clip.adjust[id] === RESTING_ADJUST[id])}
              onClick={() => {
                const adjust = { ...clip.adjust };
                for (const { id } of tools) adjust[id] = RESTING_ADJUST[id];
                // Auto's amount rescales all it set, so a partly reset clip lets go of it.
                onEdit({ adjust, auto_adjust: null }, true);
              }}
            />
          }
        >
          {tools.map((tool) => (
            <InspectorSlider
              key={tool.id}
              {...adjustRange(tool.id)}
              label={tool.label}
              value={clip.adjust[tool.id]}
              resting={RESTING_ADJUST[tool.id]}
              unit={adjustUnit(tool.id)}
              onChange={(value, final) =>
                onEdit({ adjust: { ...clip.adjust, [tool.id]: value } }, final)
              }
            />
          ))}
        </Section>
      ))}
    </>
  );
}
