import type { AnvilBuddyAnimation } from "./plays";

type Animations = readonly AnvilBuddyAnimation[];
/** The shortest and the longest wait. */
export type WaitRange = readonly [minMs: number, maxMs: number];

/** What the buddy does by itself in one place of the app. */
export interface AnvilBuddyScene {
  /** Loops while nothing else plays; it neither blinks nor idles then. */
  rest?: AnvilBuddyAnimation;
  /** One of these plays now and then, never the same twice in a row unless it is the only one. */
  idles?: Animations;
  /** Takes every other turn of the idles, while there is work. */
  work?: Animations;
  /** The wait before the first idle. */
  first?: WaitRange;
  /** The wait from the start of one idle to the next; null plays only the first. */
  again?: WaitRange | null;
}

// About once a minute: often enough to feel alive, rarely enough not to distract.
export const SIDEBAR_WAIT: WaitRange = [45_000, 90_000];
export const SIDEBAR_IDLES = [
  "glance",
  "hop",
  "twinkle",
  "dance",
  "doze",
  "wink",
  "shine",
  "think",
  "music",
  "butterfly",
  "portrait",
  "sneeze",
] as const satisfies Animations;
/** Joins them while the gallery snowfall is on. */
export const SNOWFALL_IDLES = [...SIDEBAR_IDLES, "snowcap"] as const satisfies Animations;

export const LOADING_ANIMATIONS = [
  "loading",
  "comet",
  "line",
  "trot",
] as const satisfies Animations;

/** Activity while nothing runs. */
export const NAPS = ["sleep", "slumber", "catnap"] as const satisfies Animations;

// An empty place holds nothing else to look at, so its plays start soon and come more often.
const EMPTY_PLACE = { first: [600, 1200], again: [25_000, 45_000] } as const;

export const ANVIL_BUDDY_SCENES = {
  resting: {},
  "empty-folder": { ...EMPTY_PLACE, idles: ["weed", "moth", "fishing"] },
  "queue-cleared": { ...EMPTY_PLACE, idles: ["party", "fireworks"], again: null },
  statistics: { ...EMPTY_PLACE, idles: ["lens"] },
  training: { ...EMPTY_PLACE, idles: ["reps"] },
  studio: { ...EMPTY_PLACE, idles: ["clapper"] },
  "not-rendered": { ...EMPTY_PLACE, idles: ["canvas"] },
} as const satisfies Record<string, AnvilBuddyScene>;
export type AnvilBuddySceneName = keyof typeof ANVIL_BUDDY_SCENES;
