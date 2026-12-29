import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Shows an edit at once and saves it when it has been left alone for a moment, or when its
 * control goes away: a dragged slider saves once, not at every step.
 */
export function useDeferredSave<T>(
  saved: T,
  save: (value: T) => void,
  delayMs = 400,
): [value: T, change: (value: T) => void, cancel: () => void] {
  const [draft, setDraft] = useState<{ value: T } | null>(null);
  const saveRef = useRef(save);
  const pendingRef = useRef<{ value: T; timer: number } | null>(null);

  useEffect(() => {
    saveRef.current = save;
  });

  const flush = useCallback(() => {
    const pending = pendingRef.current;
    if (!pending) return;
    window.clearTimeout(pending.timer);
    pendingRef.current = null;
    saveRef.current(pending.value);
    setDraft(null);
  }, []);
  useEffect(() => flush, [flush]);

  const cancel = useCallback(() => {
    const pending = pendingRef.current;
    if (pending) {
      window.clearTimeout(pending.timer);
      pendingRef.current = null;
    }
    setDraft(null);
  }, []);

  const change = useCallback(
    (value: T) => {
      if (pendingRef.current) window.clearTimeout(pendingRef.current.timer);
      pendingRef.current = { value, timer: window.setTimeout(flush, delayMs) };
      setDraft({ value });
    },
    [delayMs, flush],
  );

  return [draft ? draft.value : saved, change, cancel];
}
