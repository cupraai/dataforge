import { useCallback, useEffect, useState } from "react";
import { prefersReducedMotion } from "@/shared/lib/motion";
import type { AnvilBuddyAnimation } from "@/shared/ui/AnvilBuddy";

export const ANVIL_BUDDY_IDLE_ANIMATIONS = [
  "blink",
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

// About once a minute: often enough to feel alive, rarely enough not to distract.
export const ANVIL_BUDDY_IDLE_MIN_MS = 45_000;
export const ANVIL_BUDDY_IDLE_MAX_MS = 90_000;

export function pickIdleDelay(random: () => number = Math.random): number {
  return (
    ANVIL_BUDDY_IDLE_MIN_MS +
    Math.floor(random() * (ANVIL_BUDDY_IDLE_MAX_MS - ANVIL_BUDDY_IDLE_MIN_MS))
  );
}

/** Any idle animation but `previous`, so none plays twice in a row. */
export function pickIdleAnimation(
  previous: AnvilBuddyIdleAnimation | null,
  random: () => number = Math.random,
): AnvilBuddyIdleAnimation {
  const choices = ANVIL_BUDDY_IDLE_ANIMATIONS.filter((name) => name !== previous);
  return choices[Math.floor(random() * choices.length)] ?? ANVIL_BUDDY_IDLE_ANIMATIONS[0];
}

/**
 * The sidebar anvil buddy's animation: `bonk` plays when it is pressed, and now and then it plays
 * an idle one of its own. Idles skip a hidden tab, reduced motion, and a play already running.
 */
export function useAnvilBuddyAnimation() {
  const [animation, setAnimation] = useState<AnvilBuddyAnimation | null>(null);

  useEffect(() => {
    let previous: AnvilBuddyIdleAnimation | null = null;
    let timer = 0;
    const schedule = () => {
      timer = window.setTimeout(() => {
        if (document.visibilityState === "visible" && !prefersReducedMotion()) {
          const next = pickIdleAnimation(previous);
          previous = next;
          setAnimation((current) => current ?? next);
        }
        schedule();
      }, pickIdleDelay());
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, []);

  // Setting "bonk" again mid-bonk changes nothing, so the strike plays out instead of restarting.
  const bonk = useCallback(() => setAnimation("bonk"), []);
  const done = useCallback(() => setAnimation(null), []);
  return { animation, bonk, done };
}
