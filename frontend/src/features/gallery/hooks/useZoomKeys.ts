import { useContext, useEffect } from "react";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import { isEditableTarget } from "@/shared/lib/isEditableTarget";
import { matchesShortcut, SHORTCUTS } from "@/shared/lib/shortcuts";
import { DialogSuspendedContext } from "@/shared/ui/dialogSuspendedContext";

export interface ZoomKeyActions {
  zoomIn: () => void;
  zoomOut: () => void;
  actualSize: () => void;
  fit: () => void;
}

const BINDINGS = [
  [SHORTCUTS.zoomActualSize, "actualSize"],
  [SHORTCUTS.zoomFit, "fit"],
  [SHORTCUTS.zoomIn, "zoomIn"],
  [SHORTCUTS.zoomOut, "zoomOut"],
] as const;

/** `+`, `-`, `1` and `0` for the one picture a view is about; never while typing. */
export function useZoomKeys(enabled: boolean, actions: ZoomKeyActions): void {
  const suspended = useContext(DialogSuspendedContext);
  const actionsRef = useLatestRef(actions);

  useEffect(() => {
    if (!enabled || suspended) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isEditableTarget(event)) return;
      const hit = BINDINGS.find(([shortcut]) => matchesShortcut(event, shortcut));
      if (!hit) return;
      event.preventDefault();
      actionsRef.current[hit[1]]();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [actionsRef, enabled, suspended]);
}
