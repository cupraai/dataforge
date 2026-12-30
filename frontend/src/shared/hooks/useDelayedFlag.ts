import { useEffect, useState } from "react";

/**
 * Becomes `true` only after `active` stays `true` for `delayMs`, and clears immediately once
 * `active` turns `false`. Keeps fast operations from flashing a progress indicator.
 */
export function useDelayedFlag(active: boolean, delayMs: number): boolean {
  const [shown, setShown] = useState(false);

  if (!active && shown) {
    setShown(false);
  }

  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => setShown(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [active, delayMs]);

  return active && shown;
}
