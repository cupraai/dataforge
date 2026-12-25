import type { PointerEvent as ReactPointerEvent } from "react";

/** ``dx`` and ``dy`` are pixels from the press; ``final`` is true once, when it is let go. */
type Follow = (dx: number, dy: number, event: PointerEvent, final: boolean) => void;

/** A press that travels no further than this is a click. */
const CLICK_PX = 3;

/** Follows a press until it is let go; ``onClick`` runs instead when it never really moved. */
export function dragPointer(
  event: ReactPointerEvent<Element>,
  onMove: Follow,
  onClick?: () => void,
): void {
  if (event.button !== 0) return;
  event.preventDefault();
  event.stopPropagation();
  const { clientX, clientY, currentTarget, pointerId } = event;
  // Keeps the cursor of what was pressed, wherever the pointer goes.
  currentTarget.setPointerCapture?.(pointerId);
  let moved = false;
  const report = (next: PointerEvent, final: boolean) => {
    if (next.pointerId !== pointerId) return;
    const dx = next.clientX - clientX;
    const dy = next.clientY - clientY;
    moved ||= Math.hypot(dx, dy) >= CLICK_PX;
    if (final) {
      window.removeEventListener("pointermove", follow);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    }
    if (moved) onMove(dx, dy, next, final);
    else if (final) onClick?.();
  };
  const follow = (next: PointerEvent) => report(next, false);
  const stop = (next: PointerEvent) => report(next, true);
  window.addEventListener("pointermove", follow);
  window.addEventListener("pointerup", stop);
  window.addEventListener("pointercancel", stop);
}
