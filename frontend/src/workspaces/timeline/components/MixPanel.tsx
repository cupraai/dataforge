import { percent } from "@/features/videoEditor/lib/sliderUnits";
import type { Project, Track } from "@/features/videoEditor/lib/timeline";
import { iconMic } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import type { VideoProjectMix } from "@/shared/types";
import { IconButton } from "@/shared/ui/IconButton";
import { Hint, InspectorSlider, Section } from "./InspectorParts";

/** ``final`` is false while a slider is still being dragged, as for a clip edit. */
export type TrackEdit = (trackId: string, patch: Partial<Track>, final: boolean) => void;
export type MixEdit = (patch: Partial<VideoProjectMix>, final: boolean) => void;

const LEVEL = { resting: 1, min: 0, max: 2, step: 0.01, unit: percent };

/** Levels for each sound track and the whole mix, and how far speech lowers the rest. */
export function MixPanel({
  project,
  onTrackEdit,
  onMixEdit,
}: {
  project: Project;
  onTrackEdit: TrackEdit;
  onMixEdit: MixEdit;
}) {
  const audio = project.tracks.filter((track) => track.kind === "audio");
  const speech = audio.filter((track) => track.speech).map((track) => track.name);
  return (
    <>
      <Section title="Tracks">
        {audio.map((track) => (
          <InspectorSlider
            key={track.id}
            {...LEVEL}
            label={track.name}
            name={`${track.name} level`}
            value={track.gain}
            onChange={(gain, final) => onTrackEdit(track.id, { gain }, final)}
            trailing={
              <IconButton
                icon={iconMic}
                label={`${track.name} is speech`}
                tooltip={
                  track.speech ? "Speech: the others get quieter while it sounds" : "Mark as speech"
                }
                className={classNames(
                  "video-editor__key",
                  track.speech && "video-editor__key--speech",
                )}
                aria-pressed={track.speech}
                size="2xs"
                variant="ghost"
                onClick={() => onTrackEdit(track.id, { speech: !track.speech }, true)}
              />
            }
          />
        ))}
      </Section>
      <Section title="Under speech">
        <InspectorSlider
          label="Others at"
          name="Level of the others under speech"
          value={project.mix.duck_gain}
          resting={0.25}
          min={0}
          max={1}
          step={0.01}
          unit={percent}
          onChange={(duck_gain, final) => onMixEdit({ duck_gain }, final)}
        />
        <Hint>
          {speech.length > 0
            ? `While ${speech.join(" or ")} sounds, the other tracks drop to this level.`
            : "Mark a track as speech with the microphone, and the others make room for it."}
        </Hint>
      </Section>
      <Section title="Everything">
        <InspectorSlider
          {...LEVEL}
          label="Master"
          name="Master level"
          value={project.mix.master_gain}
          onChange={(master_gain, final) => onMixEdit({ master_gain }, final)}
        />
      </Section>
    </>
  );
}
