import type { ReactNode } from "react";
import { RESTING_ADJUST } from "@/entities/edit/colorAdjust";
import {
  CLIP_TAB_LABELS,
  FIT_OPTIONS,
  LONGEST_FADE_SLIDER,
  TAB_CHANGED,
  type ClipTab,
} from "@/workspaces/timeline/lib/clipTabs";
import { percent, seconds } from "@/entities/edit/sliderUnits";
import type { Clip, Project } from "@/workspaces/timeline/lib/timeline";
import { useTabList } from "@/shared/hooks/useTabList";
import { iconLayers } from "@/shared/icons";
import { Button } from "@/shared/ui/Button";
import { SegmentedControl } from "@/shared/ui/SegmentedControl";
import { TabList } from "@/shared/ui/TabList";
import { GradePresets } from "./GradePresets";
import { Hint, InspectorHead, InspectorSlider, Section } from "./InspectorParts";
import { SharedSound } from "./SoundTab";
import { TimecodeField } from "@/entities/edit/ui/TimecodeField";

/** Returns the change for one clip, or null when the setting does not apply to it. */
export type BatchEdit = (patch: (clip: Clip) => Partial<Clip> | null, final: boolean) => void;

interface MultiClipInspectorProps {
  project: Project;
  selection: Clip[];
  tab: ClipTab;
  onTab: (tab: ClipTab) => void;
  onBatchEdit: BatchEdit;
  /** Sets the length of the selected stills and titles. */
  onBatchLength: (seconds: number, final: boolean) => void;
  actions: ReactNode;
  onClose?: () => void;
  /** Sound clips whose noise-reduced proxy is still rendering. */
  preparingSound: ReadonlySet<string>;
}

const isPictured = (clip: Clip) => clip.kind === "video" || clip.kind === "image";
const isVisible = (clip: Clip) => clip.kind !== "audio";
const isSound = (clip: Clip) => clip.kind === "audio";
const isSized = (clip: Clip) => clip.kind === "image" || clip.kind === "title";

/** The first clip's value, and whether the others differ from it. */
function shared(clips: Clip[], read: (clip: Clip) => number): { value: number; mixed: boolean } {
  const value = read(clips[0]);
  return { value, mixed: clips.some((clip) => Math.abs(read(clip) - value) > 1e-6) };
}

function counted(count: number, noun: string): string | null {
  return count > 0 ? `${count} ${noun}${count === 1 ? "" : "s"}` : null;
}

/** Sets every selected clip it applies to as one undo step; differing values show as mixed. */
export function MultiClipInspector({
  project,
  selection,
  tab,
  onTab,
  onBatchEdit,
  onBatchLength,
  actions,
  onClose,
  preparingSound,
}: MultiClipInspectorProps) {
  const pictured = selection.filter(isPictured);
  const visible = selection.filter(isVisible);
  const sound = selection.filter(isSound);
  const sized = selection.filter(isSized);

  const tabs: ClipTab[] = ["clip"];
  if (visible.length > 0) tabs.push("frame");
  if (pictured.length > 0) tabs.push("color");
  if (sound.length > 0) tabs.push("sound");
  const active = tabs.includes(tab) ? tab : "clip";
  const tabList = useTabList(tabs, active, onTab);

  /** Edits only the clips ``applies`` is true for. */
  const editOf =
    (applies: (clip: Clip) => boolean, patch: (value: number, clip: Clip) => Partial<Clip>) =>
    (value: number, final: boolean) =>
      onBatchEdit((clip) => (applies(clip) ? patch(value, clip) : null), final);
  const fade = {
    resting: 0,
    min: 0,
    max: Math.min(LONGEST_FADE_SLIDER, ...selection.map((clip) => clip.duration / 2)),
    step: 1 / project.frame_rate,
    unit: seconds,
  };
  const meta = [
    counted(pictured.length, "picture"),
    counted(visible.length - pictured.length, "title"),
    counted(sound.length, "sound"),
  ];
  return (
    <>
      <InspectorHead
        icon={iconLayers}
        title={`${selection.length} clips`}
        meta={meta.filter(Boolean).join(", ")}
        onClose={onClose}
        actions={actions}
      />
      <TabList
        tabs={tabList}
        item={(id) => ({ label: CLIP_TAB_LABELS[id] })}
        label="Settings"
        className="video-editor__tabs"
      />
      <div
        {...tabList.panelProps(active)}
        key={active}
        className="video-editor__settings"
        data-scroll-lock-allow
      >
        {active === "clip" && (
          <>
            {sized.length > 0 && (
              <Section title="Length of stills and titles">
                <TimecodeField
                  scrub
                  label="Length of the selected stills and titles"
                  className="video-editor__time-field"
                  value={sized[0].duration}
                  frameRate={project.frame_rate}
                  onCommit={onBatchLength}
                />
                {shared(sized, (clip) => clip.duration).mixed && (
                  <Hint>They differ now; a time here gives all the same length.</Hint>
                )}
              </Section>
            )}
            <Section title="Fades">
              <InspectorSlider
                {...fade}
                {...shared(selection, (clip) => clip.fade_in)}
                label="In"
                name="Fade in"
                onChange={editOf(
                  () => true,
                  (fade_in) => ({ fade_in }),
                )}
              />
              <InspectorSlider
                {...fade}
                {...shared(selection, (clip) => clip.fade_out)}
                label="Out"
                name="Fade out"
                onChange={editOf(
                  () => true,
                  (fade_out) => ({ fade_out }),
                )}
              />
            </Section>
          </>
        )}

        {active === "frame" && (
          <Section title="Place">
            {pictured.length > 0 && (
              <>
                <SegmentedControl
                  label="Fit"
                  size="sm"
                  stretch
                  value={
                    pictured.every((clip) => clip.fit === pictured[0].fit) ? pictured[0].fit : null
                  }
                  options={FIT_OPTIONS}
                  onChange={(fit) =>
                    onBatchEdit((clip) => (isPictured(clip) ? { fit } : null), true)
                  }
                />
                <InspectorSlider
                  {...shared(pictured, (clip) => clip.transform.scale)}
                  label="Scale"
                  resting={1}
                  min={0.05}
                  max={4}
                  step={0.01}
                  unit={percent}
                  onChange={editOf(isPictured, (scale, clip) => ({
                    transform: { ...clip.transform, scale },
                  }))}
                />
              </>
            )}
            <InspectorSlider
              {...shared(visible, (clip) => clip.transform.opacity)}
              label="Opacity"
              resting={1}
              min={0}
              max={1}
              step={0.01}
              unit={percent}
              onChange={editOf(isVisible, (opacity, clip) => ({
                transform: { ...clip.transform, opacity },
              }))}
            />
          </Section>
        )}

        {active === "color" && (
          <>
            <GradePresets
              onApply={(adjust) =>
                onBatchEdit(
                  (clip) => (isPictured(clip) ? { adjust, auto_adjust: null } : null),
                  true,
                )
              }
            />
            <Hint>
              Gives all {pictured.length} pictures the same grade. Single sliders stay with each
              clip.
            </Hint>
            <Button
              size="sm"
              disabled={!pictured.some(TAB_CHANGED.color)}
              onClick={() =>
                onBatchEdit(
                  (clip) =>
                    isPictured(clip) ? { adjust: { ...RESTING_ADJUST }, auto_adjust: null } : null,
                  true,
                )
              }
            >
              Reset color
            </Button>
          </>
        )}

        {active === "sound" && (
          <>
            <Section title="Volume">
              <InspectorSlider
                {...shared(sound, (clip) => clip.gain)}
                label="Clips"
                name="Volume of the clips"
                resting={1}
                min={0}
                max={2}
                step={0.01}
                unit={percent}
                onChange={editOf(isSound, (gain) => ({ gain }))}
              />
            </Section>
            <SharedSound
              effects={sound[0].audio_effects}
              mixed={(key) => shared(sound, (clip) => clip.audio_effects[key]).mixed}
              preparing={sound.some((clip) => preparingSound.has(clip.id))}
              onChange={(change, final) =>
                onBatchEdit(
                  (clip) =>
                    isSound(clip) ? { audio_effects: { ...clip.audio_effects, ...change } } : null,
                  final,
                )
              }
            />
          </>
        )}
      </div>
    </>
  );
}
