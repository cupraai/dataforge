import { FIT_OPTIONS, RESTING_TRANSFORM, TAB_CHANGED } from "@/workspaces/timeline/lib/clipTabs";
import {
  cropEdges,
  cropOf,
  cropPatch,
  withCropEdge,
  type CropEdge,
} from "@/workspaces/timeline/lib/cropEdges";
import { clipValueAt, setValueAt, timeOnClip } from "@/workspaces/timeline/lib/keyframes";
import { degrees, percent } from "@/entities/edit/sliderUnits";
import type { Clip } from "@/workspaces/timeline/lib/timeline";
import { iconCrop } from "@/shared/icons";
import { Button } from "@/shared/ui/Button";
import { NumberField } from "@/shared/ui/NumberField";
import { SegmentedControl } from "@/shared/ui/SegmentedControl";
import { Hint, ResetSection, Section, type ClipEdit } from "./InspectorParts";
import { KeyedSlider, KeyframeButton } from "./KeyframeControls";

const CROP_EDGES: readonly { edge: CropEdge; label: string }[] = [
  { edge: "left", label: "Left" },
  { edge: "right", label: "Right" },
  { edge: "top", label: "Top" },
  { edge: "bottom", label: "Bottom" },
];

/** Where the picture lies on the canvas, and what is cut off it. */
export function FrameTab({
  clip,
  time,
  onEdit,
  cropping,
  onCropping,
}: {
  clip: Clip;
  time: number;
  onEdit: ClipEdit;
  cropping: boolean;
  onCropping: (on: boolean) => void;
}) {
  const title = clip.kind === "title";
  const at = timeOnClip(clip, time);
  const common = { clip, time, onEdit };
  const crop = cropOf(clip);
  const edges = cropEdges(crop);
  const position = (property: "x" | "y", label: string) => (
    <>
      <NumberField
        label={label}
        name={`Position ${label}`}
        unit="%"
        min={-200}
        max={200}
        step={0.1}
        nudge={0.5}
        value={clipValueAt(clip, property, at) * 100}
        onChange={(value, final) =>
          onEdit(setValueAt(clip, property, at, (value ?? 0) / 100), final)
        }
      />
      <KeyframeButton {...common} property={property} label={`position ${label}`} />
    </>
  );
  return (
    <>
      <Section
        title="Place"
        end={
          <ResetSection
            label={title ? "Reset place" : "Reset place and crop"}
            disabled={!TAB_CHANGED.frame(clip)}
            onClick={() =>
              onEdit(
                {
                  transform: RESTING_TRANSFORM,
                  crop: null,
                  keyframes: {
                    ...clip.keyframes,
                    x: [],
                    y: [],
                    scale: [],
                    rotation: [],
                    opacity: [],
                  },
                },
                true,
              )
            }
          />
        }
      >
        {!title && (
          <SegmentedControl
            label="Fit"
            size="sm"
            stretch
            value={clip.fit}
            options={FIT_OPTIONS}
            onChange={(fit) => onEdit({ fit }, true)}
          />
        )}
        <div className="video-editor__position">
          {position("x", "X")}
          {position("y", "Y")}
        </div>
        <KeyedSlider
          {...common}
          property="scale"
          label="Scale"
          resting={1}
          min={0.05}
          max={4}
          step={0.01}
          unit={percent}
        />
        <KeyedSlider
          {...common}
          property="rotation"
          label="Rotation"
          resting={0}
          min={-180}
          max={180}
          step={1}
          unit={degrees}
        />
        <KeyedSlider
          {...common}
          property="opacity"
          label="Opacity"
          resting={1}
          min={0}
          max={1}
          step={0.01}
          unit={percent}
        />
      </Section>
      {!title && (
        <Section
          title="Crop"
          end={
            <Button
              icon={iconCrop}
              size="sm"
              pressed={cropping}
              onClick={() => onCropping(!cropping)}
            >
              {cropping ? "Done" : "On the picture"}
            </Button>
          }
        >
          <div className="video-editor__columns">
            {CROP_EDGES.map(({ edge, label }) => (
              <NumberField
                key={edge}
                label={label}
                name={`Crop ${label.toLowerCase()}`}
                unit="%"
                min={0}
                max={95}
                step={0.1}
                nudge={0.5}
                value={edges[edge] * 100}
                onChange={(value, final) =>
                  onEdit(cropPatch(withCropEdge(crop, edge, (value ?? 0) / 100)), final)
                }
              />
            ))}
          </div>
        </Section>
      )}
      <Hint>
        {title
          ? "Drag the title on the picture. A corner sizes it, a double-click opens its text."
          : "On the picture: drag to move, a corner to size, the knob to turn."}
      </Hint>
    </>
  );
}
