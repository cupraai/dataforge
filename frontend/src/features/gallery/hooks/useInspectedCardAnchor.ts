import { useEffect, useLayoutEffect, useRef } from "react";

interface Anchor {
  path: string;
  top: number;
  layoutKey: string;
}

/** The card a reflow anchored, and its offset from the top of the view. */
interface Hold {
  path: string;
  top: number;
  inView: number;
}

/**
 * Keeps the inspected card in place on reflow by scrolling before paint, and holds it there while
 * rows measured afterwards move it, until the user scrolls. `topOf` is read after commit; a scroll
 * goes through `scrollTo`, which must also bring whatever draws from the offset up to date.
 */
export function useInspectedCardAnchor(
  scrollElement: HTMLElement | null,
  inspectedPath: string | null | undefined,
  layoutKey: string,
  topOf: (path: string) => number | null,
  scrollTo: (offset: number) => void,
): void {
  const anchorRef = useRef<Anchor | null>(null);
  const holdRef = useRef<Hold | null>(null);
  // Where the card was last seen. A shorter layout clamps scrollTop as soon as it is laid out, and a
  // virtualizer corrects it for rows measured this commit; both reach scroll events only later.
  const offsetRef = useRef(0);

  useEffect(() => {
    if (!scrollElement) return;
    const read = () => {
      offsetRef.current = scrollElement.scrollTop;
    };
    const release = () => {
      holdRef.current = null;
    };
    read();
    scrollElement.addEventListener("scroll", read, { passive: true });
    scrollElement.addEventListener("wheel", release, { passive: true });
    scrollElement.addEventListener("touchstart", release, { passive: true });
    scrollElement.addEventListener("pointerdown", release);
    document.addEventListener("keydown", release);
    return () => {
      scrollElement.removeEventListener("scroll", read);
      scrollElement.removeEventListener("wheel", release);
      scrollElement.removeEventListener("touchstart", release);
      scrollElement.removeEventListener("pointerdown", release);
      document.removeEventListener("keydown", release);
    };
  }, [scrollElement]);

  // Runs after every commit: the card's top can change without any argument changing.
  useLayoutEffect(() => {
    const previous = anchorRef.current;
    // The path clears a commit before the gallery widens, so the card stays the anchor.
    const path = inspectedPath || previous?.path;
    const top = path ? topOf(path) : null;
    const reflowed = previous !== null && previous.layoutKey !== layoutKey;
    anchorRef.current =
      path && top !== null && (inspectedPath || !reflowed) ? { path, top, layoutKey } : null;
    if (!scrollElement) return;

    const keep = (offset: number) => {
      const target = Math.max(0, offset);
      offsetRef.current = target;
      scrollTo(target);
    };

    if (reflowed && previous.path === path && top !== null) {
      const inView = previous.top - offsetRef.current;
      holdRef.current = { path, top, inView };
      if (top !== previous.top) keep(top - inView);
      return;
    }

    const hold = holdRef.current;
    if (!hold) return;
    const heldTop = inspectedPath && inspectedPath !== hold.path ? null : topOf(hold.path);
    if (heldTop === null) {
      holdRef.current = null;
      return;
    }
    // Acting only on a move keeps a clamped offset from scrolling on every commit.
    if (heldTop === hold.top) return;
    hold.top = heldTop;
    keep(heldTop - hold.inView);
  });
}
