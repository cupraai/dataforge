/** Mirrors of the `--duration-*` tokens in `abstracts/_variables.scss`, for timers that unmount. */
export const DURATION_QUICK_MS = 90;
export const DURATION_MOVE_MS = 160;
export const EASE = "cubic-bezier(0.2, 0, 0, 1)";

/** Backstop if `animationend` never fires, such as in a hidden tab that renders no frames. */
export const EXIT_FALLBACK_MS = 400;

/** The OS "reduce motion" setting; read per call so a change applies without a reload. */
export function prefersReducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

/** Smooth scrolling unless the user asked for less motion. */
export function scrollBehavior(): ScrollBehavior {
  return prefersReducedMotion() ? "auto" : "smooth";
}
