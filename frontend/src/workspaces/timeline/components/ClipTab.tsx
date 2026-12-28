import { LONGEST_FADE_SLIDER } from "@/workspaces/timeline/lib/clipTabs";
import { percent, seconds } from "@/entities/edit/sliderUnits";
import {
  clipEnd,
  EPSILON,
  findTransition,
  MIN_CLIP_SECONDS,
  nextNeighbour,
  transitionOverlap,
  type Clip,
  type Project,
} from "@/workspaces/timeline/lib/timeline";
import { MAX_SPEED, MIN_SPEED, SPEED_STEP } from "@/shared/geometry/editSpec";
import { iconUnlink } from "@/shared/icons";
import { FADE_CURVES } from "@/entities/edit/audioEffects";
import type { VideoProjectTransition } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { NumberField } from "@/shared/ui/NumberField";
import { SegmentedControl } from "@/shared/ui/SegmentedControl";
import { Tooltip } from "@/shared/ui/Tooltip";
import { Hint, InspectorSlider, Section, type ClipEdit } from "./InspectorParts";
import { KeyedSlider } from "./KeyframeControls";
import { TimecodeField } from "@/entities/edit/ui/TimecodeField";

const SPEED_PRESETS = [0.5, 1, 1.5, 2].map((value) => ({ value, label: `${value}×` }));

export interface TimingActions {
  setStart: (seconds: number, final: boolean) => void;
  setSourceIn: (seconds: number, final: boolean) => void;
  setLength: (seconds: number, final: boolean) => void;
  setSpeed: (speed: number, final: boolean) => void;
  addDissolve: () => void;
  setDissolveLength: (transitionId: string, seconds: number, final: boolean) => void;
  removeDissolve: (transitionId: string) => void;
  unlink: () => void;
}

/** When the clip plays: its place, the part of its file, speed, fades and the next cut. */
export function ClipTab({
  project,
  clip,
  time,
  onEdit,
  actions,
}: {
  project: Project;
  clip: Clip;
  time: number;
  onEdit: ClipEdit;
  actions: TimingActions;
}) {
  const audio = clip.kind === "audio";
  const timed = clip.kind === "video" || audio;
  const frameRate = project.frame_rate;
  const fade = {
    resting: 0,
    min: 0,
    max: Math.min(clip.duration, Math.max(LONGEST_FADE_SLIDER, clip.fade_in, clip.fade_out)),
    step: 1 / frameRate,
    unit: seconds,
  };
  return (
    <>
      <Section>
        <div className="video-editor__times">
          <label className="video-editor__time">
            <span>Start</span>
            <TimecodeField
              scrub
              label="Start"
              className="video-editor__time-field"
              value={clip.start}
              frameRate={frameRate}
              onCommit={actions.setStart}
            />
          </label>
          {timed && (
            <label className="video-editor__time">
              <Tooltip content="Where the clip begins in its file. Alt+drag on the clip does the same.">
                <span>From</span>
              </Tooltip>
              <TimecodeField
                scrub
                label="From"
                className="video-editor__time-field"
                value={clip.source_in}
                frameRate={frameRate}
                onCommit={actions.setSourceIn}
              />
            </label>
          )}
          <label className="video-editor__time">
            <span>Length</span>
            <TimecodeField
              scrub
              label="Length"
              className="video-editor__time-field"
              value={clip.duration}
              frameRate={frameRate}
              onCommit={actions.setLength}
            />
          </label>
        </div>
      </Section>

      {timed && (
        <Section title="Speed">
          <div className="video-editor__speed">
            {/* Any rate the preview can play, typed or set by a fitted replace. */}
            <NumberField
              name="Speed"
              unit="×"
              digits={2}
              value={clip.speed}
              min={MIN_SPEED}
              max={MAX_SPEED}
              step={SPEED_STEP}
              onChange={(value, final) => value !== null && actions.setSpeed(value, final)}
            />
            <SegmentedControl
              label="Usual speeds"
              stretch
              value={SPEED_PRESETS.find(({ value }) => value === clip.speed)?.value ?? null}
              options={SPEED_PRESETS}
              onChange={(value) => actions.setSpeed(value, true)}
            />
          </div>
        </Section>
      )}

      {audio && (
        <Section title="Volume">
          <KeyedSlider
            clip={clip}
            property="gain"
            time={time}
            label="Clip"
            name="Clip volume"
            resting={1}
            min={0}
            max={2}
            step={0.01}
            unit={percent}
            onEdit={onEdit}
          />
        </Section>
      )}

      <Section title="Fades">
        {/* A fade stops where the other begins. */}
        <InspectorSlider
          {...fade}
          label="In"
          name="Fade in"
          value={clip.fade_in}
          onChange={(value, final) =>
            onEdit({ fade_in: Math.min(value, clip.duration - clip.fade_out) }, final)
          }
        />
        <InspectorSlider
          {...fade}
          label="Out"
          name="Fade out"
          value={clip.fade_out}
          onChange={(value, final) =>
            onEdit({ fade_out: Math.min(value, clip.duration - clip.fade_in) }, final)
          }
        />
        {audio && (
          <SegmentedControl
            label="Shape of the fades"
            size="sm"
            stretch
            value={clip.fade_curve}
            options={FADE_CURVES}
            onChange={(fade_curve) => onEdit({ fade_curve }, true)}
          />
        )}
      </Section>

      {!audio && <NextClip project={project} clip={clip} actions={actions} />}

      {clip.link_id && (
        <div className="video-editor__link-row">
          <span>{audio ? "Moves with its picture" : "Moves with its sound"}</span>
          <Button icon={iconUnlink} size="sm" onClick={actions.unlink}>
            Unlink
          </Button>
        </div>
      )}
    </>
  );
}

/** How the clip ends: a hard cut, or a dissolve into the one after it. */
function NextClip({
  project,
  clip,
  actions,
}: {
  project: Project;
  clip: Clip;
  actions: TimingActions;
}) {
  const next = nextNeighbour(project, clip);
  const dissolve = findTransition(project, clip.id).find((item) => item.from_clip_id === clip.id);
  const touching = next !== undefined && next.start - clipEnd(clip) <= EPSILON;
  return (
    <Section title="Into the next clip">
      <SegmentedControl
        label="Into the next clip"
        size="sm"
        stretch
        value={dissolve ? "dissolve" : "cut"}
        options={[
          { value: "cut", label: "Cut" },
          { value: "dissolve", label: "Dissolve", disabled: !dissolve && !touching },
        ]}
        onChange={(value) => {
          if (value === "dissolve") actions.addDissolve();
          else if (dissolve) actions.removeDissolve(dissolve.id);
        }}
      />
      {dissolve ? (
        <DissolveLength
          project={project}
          dissolve={dissolve}
          onChange={actions.setDissolveLength}
        />
      ) : (
        !touching && (
          <Hint>
            {next
              ? "Close the gap first: a dissolve joins clips that touch."
              : "No clip follows on this track."}
          </Hint>
        )
      )}
    </Section>
  );
}

export function DissolveLength({
  project,
  dissolve,
  onChange,
}: {
  project: Project;
  dissolve: VideoProjectTransition;
  onChange: TimingActions["setDissolveLength"];
}) {
  const sides = [dissolve.from_clip_id, dissolve.to_clip_id].map(
    (id) => project.clips.find((clip) => clip.id === id)?.duration ?? 1,
  );
  const overlap = transitionOverlap(project, dissolve);
  const longest = Math.min(...sides) - MIN_CLIP_SECONDS;
  return (
    <InspectorSlider
      label="Length"
      name="Dissolve length"
      value={overlap}
      min={MIN_CLIP_SECONDS}
      max={Math.max(MIN_CLIP_SECONDS, Math.min(longest, Math.max(LONGEST_FADE_SLIDER, overlap)))}
      step={1 / project.frame_rate}
      unit={seconds}
      onChange={(value, final) => onChange(dissolve.id, value, final)}
    />
  );
}
