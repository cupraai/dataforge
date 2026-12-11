import { useEffect, type RefObject } from "react";
import { useLatestRef } from "@/shared/hooks/useLatestRef";

/**
 * A wheel listener that may cancel the scroll: React's own is passive, so the page or dialog would
 * scroll under a zoom.
 */
export function useNonPassiveWheel(
  ref: RefObject<HTMLElement | null>,
  onWheel: (event: WheelEvent, element: HTMLElement) => void,
  enabled = true,
): void {
  const handlerRef = useLatestRef(onWheel);
  useEffect(() => {
    const element = ref.current;
    if (!enabled || !element) return;
    const listener = (event: WheelEvent) => handlerRef.current(event, element);
    element.addEventListener("wheel", listener, { passive: false });
    return () => element.removeEventListener("wheel", listener);
  }, [enabled, handlerRef, ref]);
}
