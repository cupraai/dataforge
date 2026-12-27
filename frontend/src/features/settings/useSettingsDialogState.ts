import { useCallback, useState } from "react";
import type { SettingsPageTarget } from "@/entities/preferences/settingsSections";

interface SettingsDialogOpen {
  open: boolean;
  /** The page it opens on; unset, the first. */
  target?: SettingsPageTarget;
}

/** Whether the Settings dialog is open, and on which page. */
export function useSettingsDialogState() {
  const [state, setState] = useState<SettingsDialogOpen>({ open: false });
  // Takes no argument, so it stays safe to pass as a click handler.
  const show = useCallback(() => setState({ open: true }), []);
  const showPage = useCallback(
    (target: SettingsPageTarget) => setState({ open: true, target }),
    [],
  );
  const close = useCallback(() => setState({ open: false }), []);
  return { open: state.open, target: state.target, show, showPage, close };
}

export type SettingsDialogState = ReturnType<typeof useSettingsDialogState>;
