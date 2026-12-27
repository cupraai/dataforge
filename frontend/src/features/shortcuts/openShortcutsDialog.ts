import { lazy, type ComponentProps } from "react";
import { overlays, type OverlayHandle } from "@/shared/overlays/overlayStore";
import type { ShortcutsDialog } from "./ShortcutsDialog";

type ShortcutsDialogProps = ComponentProps<typeof ShortcutsDialog>;
type OpenShortcutsOptions = Omit<ShortcutsDialogProps, "onClose">;

const LazyShortcutsDialog = lazy(() =>
  import("./ShortcutsDialog").then((module) => ({
    default: module.ShortcutsDialog,
  })),
);

/** Opens the keyboard shortcuts dialog through the shared overlay host. */
export function openShortcutsDialog(
  props: OpenShortcutsOptions = {},
): OverlayHandle<ShortcutsDialogProps> {
  return overlays.open(LazyShortcutsDialog, props, { key: "shortcuts" });
}
