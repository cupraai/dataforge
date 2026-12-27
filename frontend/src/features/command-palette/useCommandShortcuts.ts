import { useEffect } from "react";
import { getScrollLockDepth } from "@/shared/hooks/scrollLockManager";
import { isEditableTarget } from "@/shared/lib/isEditableTarget";
import { matchesShortcut, SHORTCUTS, type ShortcutId } from "@/shared/lib/shortcuts";
import type { QuickActionItem } from "./types";
import { useLatestRef } from "@/shared/hooks/useLatestRef";

/** Legacy fallback until T3.13 migrates all commands to declare `shortcutScope`. */
export const PALETTE_BOUND_SHORTCUTS: readonly ShortcutId[] = [
  "parentFolder",
  "homeFolder",
  "newFolder",
  "toggleHiddenFolders",
];

function isPaletteBoundShortcut(item: QuickActionItem): boolean {
  if (item.shortcut === undefined) return false;
  if (item.shortcutScope !== undefined) return item.shortcutScope === "global";
  return PALETTE_BOUND_SHORTCUTS.includes(item.shortcut);
}

/** Runs a palette row from its key, so the key works exactly when the row is enabled. */
export function useCommandShortcuts(items: readonly QuickActionItem[]): void {
  const itemsRef = useLatestRef(items);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || getScrollLockDepth() > 0) return;
      // Only a Ctrl/Cmd chord reaches into a field; Alt+letter types dead keys on macOS.
      if (isEditableTarget(event) && !(event.ctrlKey || event.metaKey)) return;

      const item = itemsRef.current.find(
        (candidate) =>
          isPaletteBoundShortcut(candidate) &&
          candidate.shortcut !== undefined &&
          matchesShortcut(event, SHORTCUTS[candidate.shortcut]),
      );
      if (!item) return;

      event.preventDefault();
      if (!item.disabled) item.run();
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [itemsRef]);
}
