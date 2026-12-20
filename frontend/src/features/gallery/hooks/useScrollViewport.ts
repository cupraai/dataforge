import { useCallback, useLayoutEffect, useState } from "react";

export interface ScrollViewport {
  scrollTop: number;
  height: number;
}

const AT_TOP: ScrollViewport = { scrollTop: 0, height: 0 };

/**
 * One update per frame so a scroll burst is not a burst of visible-card searches. `scrollTo` reads
 * the offset back at once instead, so a jump draws before paint rather than as an empty frame.
 */
export function useScrollViewport(scrollElement: HTMLElement | null): {
  viewport: ScrollViewport;
  scrollTo: (offset: number) => void;
} {
  const [viewport, setViewport] = useState<ScrollViewport>(AT_TOP);

  const sync = useCallback(() => {
    if (!scrollElement) return;
    const scrollTop = scrollElement.scrollTop;
    const height = scrollElement.clientHeight;
    setViewport((current) =>
      current.scrollTop === scrollTop && current.height === height
        ? current
        : { scrollTop, height },
    );
  }, [scrollElement]);

  useLayoutEffect(() => {
    if (!scrollElement) return;

    let frame: number | null = null;

    const read = () => {
      frame = null;
      sync();
    };

    const schedule = () => {
      if (frame != null) return;
      frame = requestAnimationFrame(read);
    };

    read();
    scrollElement.addEventListener("scroll", schedule, { passive: true });
    const observer = new ResizeObserver(schedule);
    observer.observe(scrollElement);

    return () => {
      if (frame != null) cancelAnimationFrame(frame);
      scrollElement.removeEventListener("scroll", schedule);
      observer.disconnect();
    };
  }, [scrollElement, sync]);

  const scrollTo = useCallback(
    (offset: number) => {
      if (!scrollElement) return;
      scrollElement.scrollTo({ top: offset, behavior: "instant" });
      sync();
    },
    [scrollElement, sync],
  );

  return { viewport: scrollElement ? viewport : AT_TOP, scrollTo };
}
