import { useLayoutEffect, type RefObject } from "react";
import { DURATION_MOVE_MS, EASE, prefersReducedMotion } from "@/shared/lib/motion";

/**
 * Fades a folder's contents in when it opens. A Web Animation rather than a keyed remount, so the
 * gallery keeps its state and scroll.
 */
export function useFolderEntrance(contentRef: RefObject<HTMLElement | null>, folderKey: string) {
  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content || typeof content.animate !== "function" || prefersReducedMotion()) return;
    content.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: DURATION_MOVE_MS,
      easing: EASE,
    });
  }, [contentRef, folderKey]);
}
