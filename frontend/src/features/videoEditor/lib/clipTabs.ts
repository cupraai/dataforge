import { isAdjustIdentity } from "@/features/gallery/lib/colorAdjust";
import { isEffectsIdentity } from "@/shared/lib/audioEffects";
import { EQ_PROPERTIES, TRANSFORM_PROPERTIES } from "./keyframes";
import type { Clip } from "./timeline";

/** The inspector's tabs for a clip, one for each kind of work. */
export type ClipTab = "text" | "clip" | "frame" | "color" | "effects" | "sound";

/** The tabs of each kind of clip, in the order the keys 1 to 4 pick them. */
export const CLIP_TABS: Record<Clip["kind"], readonly ClipTab[]> = {
  video: ["clip", "frame", "color", "effects"],
  image: ["clip", "frame", "color", "effects"],
  audio: ["clip", "sound"],
  title: ["text", "clip", "frame"],
};

export const CLIP_TAB_LABELS: Record<ClipTab, string> = {
  text: "Text",
  clip: "Clip",
  frame: "Frame",
  color: "Color",
  effects: "Effects",
  sound: "Sound",
};

/** The tab shown for a clip: the one last used, while clips of its kind have it. */
export function clipTabOf(clip: Clip, wanted: ClipTab): ClipTab {
  const tabs = CLIP_TABS[clip.kind];
  return tabs.includes(wanted) ? wanted : tabs[0];
}

export const RESTING_TRANSFORM: Clip["transform"] = {
  x: 0,
  y: 0,
  scale: 1,
  rotation: 0,
  opacity: 1,
};

export function isEqAnimated(clip: Clip): boolean {
  return EQ_PROPERTIES.some((band) => clip.keyframes[band].length > 0);
}

/** Whether a tab holds anything that is not as it was when the clip was placed. */
export const TAB_CHANGED: Record<ClipTab, (clip: Clip) => boolean> = {
  text: () => false,
  clip: (clip) =>
    clip.speed !== 1 ||
    clip.fade_in > 0 ||
    clip.fade_out > 0 ||
    (clip.kind === "audio" && (clip.gain !== 1 || clip.keyframes.gain.length > 0)),
  frame: (clip) =>
    clip.crop !== null ||
    TRANSFORM_PROPERTIES.some(
      (property) =>
        clip.keyframes[property].length > 0 ||
        clip.transform[property] !== RESTING_TRANSFORM[property],
    ),
  color: (clip) => !isAdjustIdentity(clip.adjust) || Boolean(clip.auto_adjust),
  effects: (clip) => Boolean(clip.effect),
  sound: (clip) => !isEffectsIdentity(clip.audio_effects) || isEqAnimated(clip),
};

/** Fades longer than this are rare, and a slider over a whole song could not set a short one. */
export const LONGEST_FADE_SLIDER = 5;

export const FIT_OPTIONS = [
  { value: "fit", label: "Fit", hint: "All of the picture, with room around it" },
  { value: "fill", label: "Fill", hint: "The whole frame, cut at the edges" },
] as const;
