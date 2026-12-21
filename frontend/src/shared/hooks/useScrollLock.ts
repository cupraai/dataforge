import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { useLatestRef } from "./useLatestRef";
import {
  acquireScrollLock,
  releaseScrollLock,
  updateScrollLockClass,
  type ScrollLockClass,
} from "./scrollLockManager";

export function useScrollLock(
  active: boolean,
  lockClass: ScrollLockClass = "gallery-item-dialog-open",
  scrollElementRef?: RefObject<HTMLElement | null>,
): void {
  const handleRef = useRef<symbol | null>(null);
  const lockClassRef = useLatestRef(lockClass);

  useLayoutEffect(() => {
    if (!active) {
      if (handleRef.current) {
        releaseScrollLock(handleRef.current);
        handleRef.current = null;
      }
      return;
    }

    const scrollElement = scrollElementRef?.current ?? null;
    handleRef.current = acquireScrollLock(lockClassRef.current, scrollElement);

    return () => {
      if (handleRef.current) {
        releaseScrollLock(handleRef.current);
        handleRef.current = null;
      }
    };
  }, [active, lockClassRef, scrollElementRef]);

  useEffect(() => {
    if (!active || !handleRef.current) return;
    updateScrollLockClass(handleRef.current, lockClass);
  }, [active, lockClass]);
}
