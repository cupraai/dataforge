import { formatTimecode } from "@/entities/edit/timecode";
import { useRef, type PointerEvent } from "react";
import {
  clipValueAt,
  easingAt,
  EASINGS,
  keyframeAt,
  keyframeTimes,
  setKeyframeEasing,
  setValueAt,
  timeOnClip,
  toggleKeyframe,
  type AnimatedProperty,
} from "@/workspaces/timeline/lib/keyframes";
import type { SliderUnit } from "@/entities/edit/sliderUnits";
import { clipEnd, type Clip } from "@/workspaces/timeline/lib/timeline";
import { iconChevronLeft, iconChevronRight, iconDiamond } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import type { VideoProjectEasing } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { IconButton } from "@/shared/ui/IconButton";
import { Select } from "@/shared/ui/Select";
import { Tooltip } from "@/shared/ui/Tooltip";
import { InspectorSlider, type ClipEdit } from "./InspectorParts";

/** Keyframes closer than this are one moment. */
const SAME_MOMENT = 1e-3;

function animatedProperties(clip: Clip): AnimatedProperty[] {
  return (Object.keys(clip.keyframes) as AnimatedProperty[]).filter(
    (property) => clip.keyframes[property].length > 0,
  );
}

/** Adds or takes away the keyframe of one setting at the playhead. */
export function KeyframeButton({
  clip,
  property,
  time,
  label,
  onEdit,
}: {
  clip: Clip;
  property: AnimatedProperty;
  time: number;
  label: string;
  onEdit: ClipEdit;
}) {
  const at = timeOnClip(clip, time);
  const onKey = keyframeAt(clip, property, at) !== undefined;
  return (
    <IconButton
      icon={iconDiamond}
      label={onKey ? `Remove the keyframe for ${label}` : `Add a keyframe for ${label}`}
      tooltip={onKey ? "Remove this keyframe" : "Keyframe here"}
      className={classNames(
        "video-editor__key",
        clip.keyframes[property].length > 0 && "video-editor__key--animated",
        onKey && "video-editor__key--on",
      )}
      aria-pressed={onKey}
      size="2xs"
      variant="ghost"
      onClick={() => {
        const { keyframes, transform, gain, audio_effects } = toggleKeyframe(clip, property, at);
        onEdit({ keyframes, transform, gain, audio_effects }, true);
      }}
    />
  );
}

interface KeyedSliderProps {
  clip: Clip;
  property: AnimatedProperty;
  time: number;
  label: string;
  name?: string;
  min: number;
  max: number;
  step: number;
  resting: number;
  unit: SliderUnit;
  onEdit: ClipEdit;
}

/** Shows the value at the playhead; with a keyframe, moving it keys the playhead. */
export function KeyedSlider({ clip, property, time, onEdit, ...slider }: KeyedSliderProps) {
  const at = timeOnClip(clip, time);
  return (
    <InspectorSlider
      {...slider}
      value={clipValueAt(clip, property, at)}
      onChange={(value, final) => onEdit(setValueAt(clip, property, at, value), final)}
      trailing={
        <KeyframeButton
          clip={clip}
          property={property}
          time={time}
          label={slider.name ?? slider.label}
          onEdit={onEdit}
        />
      }
    />
  );
}

/** The clip from start to end with its keyframes, and the way back to it when it is not shown. */
export function ClipBar({
  clip,
  time,
  frameRate,
  onEdit,
  onSeek,
}: {
  clip: Clip;
  time: number;
  frameRate: number;
  onEdit: ClipEdit;
  onSeek: (time: number) => void;
}) {
  const stripRef = useRef<HTMLDivElement>(null);
  const properties = animatedProperties(clip);
  const times = keyframeTimes(clip, properties);
  const end = clipEnd(clip);
  const inside = time >= clip.start && time < end;
  const previous = times.filter((key) => key < time - SAME_MOMENT).at(-1);
  const next = times.find((key) => key > time + SAME_MOMENT);
  const easing = inside ? easingAt(clip, time) : undefined;
  const place = (at: number) => ({
    left: `${(((at - clip.start) / (clip.duration || 1)) * 100).toFixed(2)}%`,
  });
  const setEasing = (value: VideoProjectEasing) => {
    let changed = clip;
    for (const property of properties) {
      if (keyframeAt(changed, property, time)) {
        changed = setKeyframeEasing(changed, property, time, value);
      }
    }
    onEdit({ keyframes: changed.keyframes }, true);
  };
  const seekTo = (event: PointerEvent<HTMLDivElement>) => {
    const box = stripRef.current?.getBoundingClientRect();
    if (!box) return;
    const share = Math.min(1, Math.max(0, (event.clientX - box.left) / Math.max(1, box.width)));
    // Up to the last frame, so the clip stays the one shown.
    onSeek(clip.start + Math.min(share * clip.duration, clip.duration - 1 / frameRate));
  };

  return (
    <div className="video-editor__clip-bar">
      {times.length > 0 && (
        <IconButton
          icon={iconChevronLeft}
          label="Previous keyframe"
          disabled={previous === undefined}
          size="sm"
          variant="ghost"
          onClick={() => previous !== undefined && onSeek(previous)}
        />
      )}
      {/* Pointer only: the playhead's own keys go to the same places. */}
      <Tooltip content="The clip from start to end">
        <div
          ref={stripRef}
          className="video-editor__clip-strip"
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            seekTo(event);
          }}
          onPointerMove={(event) =>
            event.currentTarget.hasPointerCapture(event.pointerId) && seekTo(event)
          }
        >
          {inside && <span className="video-editor__clip-head" style={place(time)} />}
          {times.map((key) => (
            <span
              key={key}
              className={classNames(
                "video-editor__clip-key",
                inside && Math.abs(key - time) < SAME_MOMENT && "video-editor__clip-key--here",
              )}
              style={place(key)}
            />
          ))}
        </div>
      </Tooltip>
      {times.length > 0 && (
        <IconButton
          icon={iconChevronRight}
          label="Next keyframe"
          disabled={next === undefined}
          size="sm"
          variant="ghost"
          onClick={() => next !== undefined && onSeek(next)}
        />
      )}
      {!inside ? (
        <Tooltip content="The picture shows another moment">
          <Button
            size="sm"
            variant="warning"
            className="video-editor__go-to-clip"
            onClick={() => onSeek(clip.start)}
          >
            Go to clip
          </Button>
        </Tooltip>
      ) : easing ? (
        <Select
          size="xs"
          aria-label="From this keyframe to the next"
          className="video-editor__easing"
          value={easing}
          onChange={(event) => setEasing(event.target.value as VideoProjectEasing)}
        >
          {EASINGS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      ) : (
        <span className="video-editor__clip-time">
          {formatTimecode(time - clip.start, frameRate)}
        </span>
      )}
    </div>
  );
}
