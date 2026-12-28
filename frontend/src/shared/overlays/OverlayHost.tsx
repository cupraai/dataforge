import { Suspense } from "react";
import { useOverlayEntries } from "./overlayStore";

/** Mounts dialogs opened via `overlays.open(Dialog, props)`; each dialog composes `DialogShell`. */
export function OverlayHost() {
  const entries = useOverlayEntries();

  if (entries.length === 0) return null;

  return (
    <>
      {entries.map((entry) => {
        const Component = entry.Component;
        return (
          <Suspense key={entry.id} fallback={null}>
            <Component {...entry.props} onClose={entry.close} />
          </Suspense>
        );
      })}
    </>
  );
}
