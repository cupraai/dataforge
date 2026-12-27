import { useCallback, useEffect, useEffectEvent, useReducer } from "react";
import { prefersReducedMotion } from "@/shared/lib/motion";
import type { AnvilBuddyAnimation } from "./plays";
import { SIDEBAR_WAIT, type AnvilBuddyScene, type WaitRange } from "./scenes";

// Short blinks fill the quiet between idles.
export const BLINK_WAIT: WaitRange = [8_000, 20_000];
export const BLINK_TWICE_CHANCE = 0.25;
/** Presses this close together count as one volley, and the last of a volley makes it dizzy. */
export const QUICK_PRESS_MS = 800;
export const DIZZY_PRESSES = 4;
/** How long the pointer rests on the buddy, once it is still again, before it is petted. */
export const PETTING_WAIT_MS = 2_000;

const NONE: readonly AnvilBuddyAnimation[] = [];

export function pickOne<T>(choices: readonly T[], random: () => number = Math.random): T {
  return choices[Math.floor(random() * choices.length)];
}

export function randomDelay([minMs, maxMs]: WaitRange, random: () => number = Math.random): number {
  return minMs + Math.floor(random() * (maxMs - minMs));
}

/** The next idle after `previous`: work takes every other turn, and nothing repeats at once. */
export function pickIdle(
  previous: AnvilBuddyAnimation | null,
  { idles = NONE, work = NONE }: Pick<AnvilBuddyScene, "idles" | "work">,
  random: () => number = Math.random,
): AnvilBuddyAnimation | null {
  const pool = previous && work.includes(previous) ? idles : [work, idles].find((list) => list[0]);
  if (!pool?.length) return null;
  const fresh = pool.filter((name) => name !== previous);
  return pickOne(fresh.length > 0 ? fresh : pool, random);
}

interface BuddyState {
  playing: AnvilBuddyAnimation | null;
  /** The pointer is on the buddy. */
  hovered: boolean;
  /** What the next press does: a bonk and a boing take turns. */
  strike: "bonk" | "boing";
  presses: number;
  pressedAt: number;
}

type BuddyEvent =
  | { type: "press"; at: number }
  | { type: "enter" | "leave" | "pet" | "done" }
  | { type: "idle" | "blink"; next: AnvilBuddyAnimation };

const START: BuddyState = {
  playing: null,
  hovered: false,
  strike: "bonk",
  presses: 0,
  pressedAt: -Infinity,
};

const isBlink = (name: AnvilBuddyAnimation | null) => name === "blink" || name === "blink-twice";
/** An answer to a press, which plays out whatever comes. */
const isStruck = (name: AnvilBuddyAnimation | null) =>
  name === "bonk" || name === "boing" || name === "dizzy";

function reduceBuddy(state: BuddyState, event: BuddyEvent): BuddyState {
  const { playing } = state;
  switch (event.type) {
    case "press": {
      const presses = event.at - state.pressedAt < QUICK_PRESS_MS ? state.presses + 1 : 1;
      const pressed = { ...state, presses, pressedAt: event.at };
      if (playing === "dizzy") return { ...pressed, presses: 0 };
      if (presses >= DIZZY_PRESSES) return { ...pressed, playing: "dizzy", presses: 0 };
      if (isStruck(playing)) return pressed;
      const strike = state.strike === "bonk" ? "boing" : "bonk";
      return { ...pressed, playing: state.strike, strike };
    }
    case "enter":
      return { ...state, hovered: true, playing: isStruck(playing) ? playing : "perk" };
    case "leave":
      return { ...state, hovered: false, playing: playing === "petting" ? null : playing };
    case "pet":
      return playing === null && state.hovered ? { ...state, playing: "petting" } : state;
    case "idle":
      // A blink landing on this tick would otherwise cost the idle a whole wait.
      return playing === null || isBlink(playing) ? { ...state, playing: event.next } : state;
    case "blink":
      return playing === null ? { ...state, playing: event.next } : state;
    case "done":
      return { ...state, playing: null };
  }
}

/** Calls `play` after each wait, skipping a hidden tab and reduced motion. */
function playEvery(first: WaitRange, again: WaitRange | null, play: () => void): () => void {
  let timer = 0;
  const wait = (range: WaitRange) => {
    timer = window.setTimeout(() => {
      if (document.visibilityState === "visible" && !prefersReducedMotion()) play();
      if (again) wait(again);
    }, randomDelay(range));
  };
  wait(first);
  return () => window.clearTimeout(timer);
}

/**
 * Brings the anvil buddy to life: by itself it plays its scene and blinks in between, and its
 * pointer handlers perk it up, pet it, and strike it. A strike plays out whatever comes, a perk
 * cuts in on everything else, an idle only on a blink, and a blink on nothing.
 */
export function useAnvilBuddyAnimation(scene: AnvilBuddyScene) {
  const { rest, first = SIDEBAR_WAIT, again = SIDEBAR_WAIT } = scene;
  const [{ playing, hovered }, dispatch] = useReducer(reduceBuddy, START);
  // Read when an idle is due, so a job that starts or ends does not restart the wait.
  const nextIdle = useEffectEvent((previous: AnvilBuddyAnimation | null) =>
    pickIdle(previous, scene),
  );

  useEffect(() => {
    if (rest) return;
    let previous: AnvilBuddyAnimation | null = null;
    const stopIdles = playEvery(first, again, () => {
      const next = nextIdle(previous);
      if (!next) return;
      previous = next;
      dispatch({ type: "idle", next });
    });
    const stopBlinks = playEvery(BLINK_WAIT, BLINK_WAIT, () =>
      dispatch({
        type: "blink",
        next: Math.random() < BLINK_TWICE_CHANCE ? "blink-twice" : "blink",
      }),
    );
    return () => {
      stopIdles();
      stopBlinks();
    };
  }, [rest, first, again]);

  useEffect(() => {
    if (!hovered || playing !== null || prefersReducedMotion()) return;
    const timer = window.setTimeout(() => dispatch({ type: "pet" }), PETTING_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [hovered, playing]);

  return {
    animation: playing ?? rest ?? null,
    onDone: useCallback(() => dispatch({ type: "done" }), []),
    onPointerDown: useCallback(() => dispatch({ type: "press", at: performance.now() }), []),
    onPointerEnter: useCallback(() => dispatch({ type: "enter" }), []),
    onPointerLeave: useCallback(() => dispatch({ type: "leave" }), []),
  };
}
