import { useCallback, useLayoutEffect, type RefObject } from "react";
import { computeAnchoredPosition, type AnchoredPlacement } from "@/shared/lib/anchoredPosition";

export const ANCHORED_GUTTER = 16;
export const ANCHORED_OFFSET = 6;

export interface AnchoredOptions {
  placement?: AnchoredPlacement;
  offset?: number;
  gutter?: number;
  flip?: boolean;
}

export function useAnchoredPosition(
  anchorRef: RefObject<HTMLElement | null>,
  floatingRef: RefObject<HTMLElement | null>,
  active: boolean,
  {
    placement = "bottom-end",
    offset = ANCHORED_OFFSET,
    gutter = ANCHORED_GUTTER,
    flip = true,
  }: AnchoredOptions = {},
): void {
  const reposition = useCallback(() => {
    const anchor = anchorRef.current;
    const floating = floatingRef.current;
    if (!anchor || !floating) return;

    // Clear previous placement first; a leftover `left` would shrink a shrink-to-fit box.
    floating.style.left = "";
    floating.style.top = "";
    floating.style.maxWidth = "";
    floating.style.maxHeight = "";

    const anchorRect = anchor.getBoundingClientRect();

    const { left, top, side, shift, maxWidth, maxHeight } = computeAnchoredPosition({
      anchor: anchorRect,
      // The layout box: a client rect would include the entrance's scale, and the surface
      // would sit off by that much until the next placement snapped it back.
      floating: { width: floating.offsetWidth, height: floating.offsetHeight },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      placement,
      offset,
      gutter,
      flip,
    });

    floating.style.left = `${left}px`;
    floating.style.top = `${top}px`;
    if (maxWidth !== undefined) floating.style.maxWidth = `${maxWidth}px`;
    if (maxHeight !== undefined) floating.style.maxHeight = `${maxHeight}px`;
    floating.dataset.side = side;
    floating.style.setProperty("--anchored-shift", `${shift}px`);
  }, [anchorRef, floatingRef, placement, offset, gutter, flip]);

  useLayoutEffect(() => {
    if (active) reposition();
  }, [active, reposition]);

  useLayoutEffect(() => {
    if (!active) return;

    // A placement forces layout, and scroll fires many times a frame; measure once per frame.
    let frame: number | undefined;
    const schedule = () => {
      if (frame !== undefined) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        reposition();
      });
    };

    window.addEventListener("resize", schedule);
    document.addEventListener("scroll", schedule, { capture: true, passive: true });

    let observer: ResizeObserver | undefined;
    const anchor = anchorRef.current;
    const floating = floatingRef.current;
    if (typeof ResizeObserver !== "undefined" && (anchor || floating)) {
      // Ignore the initial observation; the layout effect above already placed the surface.
      const seen = new Map<Element, { width: number; height: number }>();
      observer = new ResizeObserver((entries) => {
        let resized = false;
        for (const entry of entries) {
          const { width, height } = entry.contentRect;
          const previous = seen.get(entry.target);
          seen.set(entry.target, { width, height });
          if (previous && (previous.width !== width || previous.height !== height)) {
            resized = true;
          }
        }
        if (resized) schedule();
      });
      if (anchor) observer.observe(anchor);
      if (floating) observer.observe(floating);
    }

    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedule);
      document.removeEventListener("scroll", schedule, { capture: true });
      observer?.disconnect();
    };
  }, [active, anchorRef, floatingRef, reposition]);
}
