import { useCallback, useEffect, useState } from "react";
import { prefersReducedMotion } from "@/shared/lib/motion";
import type { BrandMarkAnimation } from "@/shared/ui/BrandMark";

export const BRAND_IDLE_ANIMATIONS = [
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
] as const satisfies readonly BrandMarkAnimation[];
export type BrandIdleAnimation = (typeof BRAND_IDLE_ANIMATIONS)[number];

// About once a minute: often enough to feel alive, rarely enough not to distract.
export const BRAND_IDLE_MIN_MS = 45_000;
export const BRAND_IDLE_MAX_MS = 90_000;

export function pickIdleDelay(random: () => number = Math.random): number {
  return BRAND_IDLE_MIN_MS + Math.floor(random() * (BRAND_IDLE_MAX_MS - BRAND_IDLE_MIN_MS));
}

/** Any idle animation but `previous`, so none plays twice in a row. */
export function pickIdleAnimation(
  previous: BrandIdleAnimation | null,
  random: () => number = Math.random,
): BrandIdleAnimation {
  const choices = BRAND_IDLE_ANIMATIONS.filter((name) => name !== previous);
  return choices[Math.floor(random() * choices.length)] ?? BRAND_IDLE_ANIMATIONS[0];
}

/**
 * The sidebar logo's animation: `bonk` plays when it is pressed, and now and then it plays an idle
 * one of its own. Idles skip a hidden tab, reduced motion, and a play already running.
 */
export function useBrandAnimation() {
  const [animation, setAnimation] = useState<BrandMarkAnimation | null>(null);

  useEffect(() => {
    let previous: BrandIdleAnimation | null = null;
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
