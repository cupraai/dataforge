import { lazy } from "react";
import type { SettingsPageTarget } from "@/entities/preferences/settingsPage";
import { overlays, type OverlayHandle } from "@/shared/overlays/overlayStore";

const LazySettingsDialog = lazy(() =>
  import("./SettingsDialog").then((module) => ({
    default: module.SettingsDialog,
  })),
);

/** Opens the Settings dialog through the shared overlay host, optionally on a specific page. */
export function openSettingsDialog(
  initialPage?: SettingsPageTarget,
): OverlayHandle<{ initialPage?: SettingsPageTarget; onClose: () => void }> {
  return overlays.open(LazySettingsDialog, { initialPage }, { key: "settings" });
}
