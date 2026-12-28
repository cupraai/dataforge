import { useEffect, useRef, type MouseEvent, type PointerEvent, type RefObject } from "react";
import { useLatestRef } from "@/shared/hooks/useLatestRef";

const PX_PER_STEP = 4;
/** A press that moves less than this is a click into the field. */
const CLICK_SLOP_PX = 3;
/** How often a drag held against the window's edge goes on, where the pointer cannot. */
const EDGE_STEP_MS = 50;
const EDGE_PX = 2;

interface ScrubOptions<V extends number | null> {
  inputRef: RefObject<HTMLInputElement | null>;
  value: V;
  /** Where a drag starts while `value` is null. */
  fallback?: number;
  /** One step: 4 px of a drag. Shift moves ten times as far, Alt a tenth. */
  nudge: number;
  disabled?: boolean;
  /** The number the drag stands at, for the caller to round; `final` once it is let go. */
  onScrub: (raw: number, final: boolean) => void;
  /** Escape, or a drag back to where it began: nothing is to change. */
  onCancel: (before: V) => void;
}

interface Drag<V> {
  before: V;
  start: number;
  /** `raw` follows from `base` and the way from `originX` at the current `pace`. */
  base: number;
  originX: number;
  x: number;
  pace: number;
  raw: number;
  /** Past the slop, so letting go no longer clicks. */
  moved: boolean;
  /** The caller was told of a change. */
  sent: boolean;
  edge: -1 | 0 | 1;
  edgeTimer?: number;
  stop: AbortController;
}

/** The side of the window the pointer rests against; past it, on another screen, it moves on. */
function edgeAt(x: number): Drag<unknown>["edge"] {
  if (x >= 0 && x < EDGE_PX) return -1;
  return x >= window.innerWidth - EDGE_PX && x < window.innerWidth ? 1 : 0;
}

/**
 * Changes a number by dragging sideways on its field. A press that does not move puts the caret in
 * the field, and while the field has the focus the pointer selects its text as usual.
 */
export function useScrub<V extends number | null>(options: ScrubOptions<V>) {
  const latest = useLatestRef(options);
  const dragRef = useRef<Drag<V> | null>(null);
  const draggedRef = useRef(false);

  useEffect(
    () => () => {
      const drag = dragRef.current;
      dragRef.current = null;
      if (!drag) return;
      window.clearInterval(drag.edgeTimer);
      drag.stop.abort();
    },
    [],
  );

  const follow = (drag: Drag<V>) => {
    const steps = Math.round((drag.x - drag.originX) / PX_PER_STEP);
    const raw = drag.base + steps * latest.current.nudge * drag.pace;
    if (raw === drag.raw) return;
    drag.raw = raw;
    drag.sent = true;
    latest.current.onScrub(raw, false);
  };

  const end = (keep: boolean) => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    window.clearInterval(drag.edgeTimer);
    drag.stop.abort();
    if (!drag.sent) return;
    if (keep && drag.raw !== drag.start) latest.current.onScrub(drag.raw, true);
    else latest.current.onCancel(drag.before);
  };

  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      draggedRef.current = false;
      const { inputRef, value, fallback = 0, disabled } = latest.current;
      if (disabled || event.button !== 0 || dragRef.current) return;
      if (event.target === inputRef.current && document.activeElement === event.target) return;
      event.currentTarget.setPointerCapture?.(event.pointerId);
      const start = value ?? fallback;
      const stop = new AbortController();
      dragRef.current = {
        before: value,
        start,
        base: start,
        originX: event.clientX,
        x: event.clientX,
        pace: 1,
        raw: start,
        moved: false,
        sent: false,
        edge: 0,
        stop,
      };
      window.addEventListener(
        "keydown",
        (key) => {
          // A lone Alt would open the browser's menu when it is let go.
          if (key.key !== "Escape" && key.key !== "Alt") return;
          key.preventDefault();
          key.stopPropagation();
          if (key.key === "Escape") end(false);
        },
        { capture: true, signal: stop.signal },
      );
    },
    // The browser would move the focus into the field before it is known to be a click.
    onMouseDown: (event: MouseEvent<HTMLElement>) => {
      if (dragRef.current) event.preventDefault();
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const drag = dragRef.current;
      if (!drag) return;
      if (!drag.moved && Math.abs(event.clientX - drag.originX) < CLICK_SLOP_PX) return;
      drag.moved = true;
      draggedRef.current = true;
      const pace = event.shiftKey ? 10 : event.altKey ? 0.1 : 1;
      if (pace !== drag.pace) {
        // Goes on from where it stands, so a key pressed on the way makes no jump.
        drag.base = drag.raw;
        drag.originX = drag.x;
        drag.pace = pace;
      }
      drag.x = event.clientX;
      follow(drag);

      const edge = edgeAt(event.clientX);
      if (edge === drag.edge) return;
      drag.edge = edge;
      window.clearInterval(drag.edgeTimer);
      if (edge === 0) return;
      drag.edgeTimer = window.setInterval(() => {
        drag.originX -= edge * PX_PER_STEP;
        follow(drag);
      }, EDGE_STEP_MS);
    },
    onPointerUp: () => {
      const clicked = dragRef.current && !dragRef.current.moved;
      end(true);
      if (clicked) latest.current.inputRef.current?.focus();
    },
    onPointerCancel: () => end(true),
    onLostPointerCapture: () => end(true),
    // Letting go also clicks, and a click on a label would put the caret in the field.
    onClickCapture: (event: MouseEvent<HTMLElement>) => {
      if (!draggedRef.current) return;
      draggedRef.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
  };
}
