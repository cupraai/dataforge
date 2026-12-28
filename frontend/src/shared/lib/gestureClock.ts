/** When the pointer was pressed that is still held; null while none is. */
let pressedAt: number | null = null;

// In the capture phase it is set before anything answers the press, and it is cleared after all of
// that has answered the release.
window.addEventListener("pointerdown", () => (pressedAt = Date.now()), { capture: true });
for (const type of ["pointerup", "pointercancel"] as const) {
  window.addEventListener(type, () => (pressedAt = null));
}

/** The time, standing still while a pointer is held: a drag is one moment, however long it took. */
export function gestureNow(): number {
  return pressedAt ?? Date.now();
}
