import { useEffect, useRef, type ComponentType } from "react";
import { overlays, type OverlayComponentProps, type OverlayHandle } from "./overlayStore";

interface UseOverlaySlotOptions {
  /** Stable key so updates reuse the same overlay entry instead of stacking duplicates. */
  key: string;
  /** Called only when closed externally via the overlay host, not by `props` turning null. */
  onDismiss?: () => void;
}

/** Keeps a hook-driven dialog mounted inside `OverlayHost` while `props` is non-null. */
export function useOverlaySlot<P extends OverlayComponentProps>(
  Component: ComponentType<P>,
  props: Omit<P, "onClose"> | null,
  options: UseOverlaySlotOptions,
): void {
  const { key, onDismiss } = options;
  const handleRef = useRef<OverlayHandle<P> | null>(null);
  const silentCloseRef = useRef(false);
  const onDismissRef = useRef(onDismiss);

  useEffect(() => {
    onDismissRef.current = onDismiss;
  });

  useEffect(() => {
    if (props !== null) {
      if (handleRef.current) {
        handleRef.current.update(props);
      } else {
        handleRef.current = overlays.open(Component, props, {
          key,
          onClose: () => {
            handleRef.current = null;
            if (!silentCloseRef.current) onDismissRef.current?.();
          },
        });
      }
      return;
    }

    if (handleRef.current) {
      const current = handleRef.current;
      handleRef.current = null;
      silentCloseRef.current = true;
      current.close();
      silentCloseRef.current = false;
    }
  }, [Component, key, props]);

  useEffect(
    () => () => {
      if (handleRef.current) {
        const current = handleRef.current;
        handleRef.current = null;
        silentCloseRef.current = true;
        current.close();
        silentCloseRef.current = false;
      }
    },
    [],
  );
}
