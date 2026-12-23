import { useCallback, useEffect, useState } from "react";
import { prefersReducedMotion } from "@/shared/lib/motion";
import type { AnvilBuddyAnimation } from "@/shared/ui/AnvilBuddy";

export const ANVIL_BUDDY_IDLE_ANIMATIONS = [
  "glance",
  "hop",
  "twinkle",
  "dance",
  "doze",
  "wink",
  "shine",
  "think",
  "music",
] as const satisfies readonly AnvilBuddyAnimation[];
export type AnvilBuddyIdleAnimation = (typeof ANVIL_BUDDY_IDLE_ANIMATIONS)[number];

export const ANVIL_BUDDY_BLINKS = [
  "blink",
  "blink-twice",
] as const satisfies readonly AnvilBuddyAnimation[];
export type AnvilBuddyBlink = (typeof ANVIL_BUDDY_BLINKS)[number];

// About once a minute: often enough to feel alive, rarely enough not to distract.
export const ANVIL_BUDDY_IDLE_MIN_MS = 45_000;
export const ANVIL_BUDDY_IDLE_MAX_MS = 90_000;
// Short blinks fill the quiet between idles.
export const ANVIL_BUDDY_BLINK_MIN_MS = 8_000;
export const ANVIL_BUDDY_BLINK_MAX_MS = 20_000;
export const ANVIL_BUDDY_BLINK_TWICE_CHANCE = 0.25;

export function randomDelay(
  minMs: number,
  maxMs: number,
  random: () => number = Math.random,
): number {
  return minMs + Math.floor(random() * (maxMs - minMs));
}

/** Any idle animation but `previous`, so none plays twice in a row. */
export function pickIdleAnimation(
  previous: AnvilBuddyIdleAnimation | null,
  random: () => number = Math.random,
): AnvilBuddyIdleAnimation {
  const choices = ANVIL_BUDDY_IDLE_ANIMATIONS.filter((name) => name !== previous);
  return choices[Math.floor(random() * choices.length)] ?? ANVIL_BUDDY_IDLE_ANIMATIONS[0];
}

/** Mostly a single blink, now and then a double one. */
export function pickBlink(random: () => number = Math.random): AnvilBuddyBlink {
  return random() < ANVIL_BUDDY_BLINK_TWICE_CHANCE ? "blink-twice" : "blink";
}

function isBlink(animation: AnvilBuddyAnimation | null): boolean {
  return ANVIL_BUDDY_BLINKS.some((name) => name === animation);
}

/** Calls `play` after each random wait, skipping a hidden tab and reduced motion. */
function playEvery(minMs: number, maxMs: number, play: () => void): () => void {
  let timer = 0;
  const schedule = () => {
    timer = window.setTimeout(
      () => {
        if (document.visibilityState === "visible" && !prefersReducedMotion()) play();
        schedule();
      },
      randomDelay(minMs, maxMs),
    );
  };
  schedule();
  return () => window.clearTimeout(timer);
}

/**
 * The sidebar anvil buddy's animation: `bonk` plays when it is pressed and `perk` when the pointer
 * moves onto it. Now and then it plays an idle of its own, and blinks briefly in between. A blink
 * never interrupts a play, an idle interrupts only a blink, and a perk all but a bonk. While
 * `asleep` it only sleeps, until a pointer wakes it for one play.
 */
export function useAnvilBuddyAnimation({ asleep = false }: { asleep?: boolean } = {}) {
  const [animation, setAnimation] = useState<AnvilBuddyAnimation | null>(null);

  useEffect(() => {
    if (asleep) return;
    let previous: AnvilBuddyIdleAnimation | null = null;
    const stopIdles = playEvery(ANVIL_BUDDY_IDLE_MIN_MS, ANVIL_BUDDY_IDLE_MAX_MS, () => {
      const next = pickIdleAnimation(previous);
      previous = next;
      // A blink landing on this tick would otherwise cost the idle a whole wait.
      setAnimation((current) => (current === null || isBlink(current) ? next : current));
    });
    const stopBlinks = playEvery(ANVIL_BUDDY_BLINK_MIN_MS, ANVIL_BUDDY_BLINK_MAX_MS, () => {
      const next = pickBlink();
      setAnimation((current) => current ?? next);
    });
    return () => {
      stopIdles();
      stopBlinks();
    };
  }, [asleep]);

  // Setting "bonk" again mid-bonk changes nothing, so the strike plays out instead of restarting.
  const bonk = useCallback(() => setAnimation("bonk"), []);
  // The same goes for a perk, which also never cuts a bonk short.
  const perk = useCallback(
    () => setAnimation((current) => (current === "bonk" ? current : "perk")),
    [],
  );
  const done = useCallback(() => setAnimation(null), []);
  return { animation: animation ?? (asleep ? ("sleep" as const) : null), bonk, perk, done };
}
