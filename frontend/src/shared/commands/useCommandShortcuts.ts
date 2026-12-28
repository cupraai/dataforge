import { useEffect } from "react";
import type { CommandShortcutScope } from "@/shared/commands/command";
import { getScrollLockDepth } from "@/shared/hooks/scrollLockManager";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import { isEditableTarget } from "@/shared/lib/isEditableTarget";
import {
  matchesShortcut,
  SHORTCUTS,
  type ShortcutDefinition,
  type ShortcutId,
} from "@/shared/lib/shortcuts";

export interface ShortcutCommand {
  shortcut?: ShortcutId;
  shortcutScope?: CommandShortcutScope;
  disabled?: boolean;
  run: () => void;
}

export interface UseCommandShortcutsOptions {
  /** Which commands to bind here: `"global"` for app-wide keys, `"local"` for an owning surface. */
  scope?: CommandShortcutScope;
  enabled?: boolean;
  /** Return true to leave a matched event untouched (e.g. inside the docked inspector). */
  ignoreEvent?: (event: KeyboardEvent, command: ShortcutCommand) => boolean;
}

/**
 * Runs a command from its declared shortcut so each key works strictly when its row is enabled.
 * Commands must declare `shortcutScope` explicitly; unbound shortcuts are ignored.
 */
export function useCommandShortcuts(
  commands: readonly ShortcutCommand[],
  options: UseCommandShortcutsOptions = {},
): void {
  const commandsRef = useLatestRef(commands);
  const optionsRef = useLatestRef(options);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const { scope = "global", enabled = true, ignoreEvent } = optionsRef.current;
      if (!enabled || event.defaultPrevented || getScrollLockDepth() > 0) return;

      const command = commandsRef.current.find(
        (candidate) =>
          candidate.shortcut !== undefined &&
          candidate.shortcutScope === scope &&
          matchesShortcut(event, SHORTCUTS[candidate.shortcut]),
      );
      if (!command || command.shortcut === undefined) return;
      if (ignoreEvent?.(event, command)) return;
      const shortcut: ShortcutDefinition = SHORTCUTS[command.shortcut];
      if (isEditableTarget(event) && !shortcut.inEditable) return;

      event.preventDefault();
      if (!command.disabled) command.run();
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [commandsRef, optionsRef]);
}
