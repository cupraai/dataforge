import { fireEvent, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  acquireScrollLock,
  releaseScrollLock,
  resetScrollLockManagerForTests,
} from "@/shared/hooks/scrollLockManager";
import { useCommandShortcuts, type ShortcutCommand } from "./useCommandShortcuts";

afterEach(() => {
  resetScrollLockManagerForTests();
});

describe("useCommandShortcuts", () => {
  it("runs only commands matching the requested shortcutScope", () => {
    const runGlobal = vi.fn<() => void>();
    const runLocal = vi.fn<() => void>();
    const runUnscoped = vi.fn<() => void>();
    const commands: ShortcutCommand[] = [
      { shortcut: "newFolder", shortcutScope: "global", run: runGlobal },
      { shortcut: "selectAll", shortcutScope: "local", run: runLocal },
      { shortcut: "toggleHiddenFolders", run: runUnscoped },
    ];

    renderHook(() => useCommandShortcuts(commands));

    fireEvent.keyDown(window, { key: "n", altKey: true });
    fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    fireEvent.keyDown(window, { key: "h", altKey: true });

    expect(runGlobal).toHaveBeenCalledOnce();
    expect(runLocal).not.toHaveBeenCalled();
    expect(runUnscoped).not.toHaveBeenCalled();
  });

  it("binds local surface commands when scope is local", () => {
    const runLocal = vi.fn<() => void>();
    const runGlobal = vi.fn<() => void>();
    const commands: ShortcutCommand[] = [
      { shortcut: "selectAll", shortcutScope: "local", run: runLocal },
      { shortcut: "newFolder", shortcutScope: "global", run: runGlobal },
    ];

    renderHook(() => useCommandShortcuts(commands, { scope: "local" }));

    fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    fireEvent.keyDown(window, { key: "n", altKey: true });

    expect(runLocal).toHaveBeenCalledOnce();
    expect(runGlobal).not.toHaveBeenCalled();
  });

  it("swallows a disabled command's key without running it", () => {
    const run = vi.fn<() => void>();
    const commands: ShortcutCommand[] = [
      { shortcut: "homeFolder", shortcutScope: "global", disabled: true, run },
    ];

    renderHook(() => useCommandShortcuts(commands));

    const event = new KeyboardEvent("keydown", {
      key: "Home",
      altKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(run).not.toHaveBeenCalled();
  });

  it("respects inEditable so Ctrl+, fires in inputs while Ctrl+Z and Alt+N do not", () => {
    const onSettings = vi.fn<() => void>();
    const onUndo = vi.fn<() => void>();
    const onNewFolder = vi.fn<() => void>();
    const commands: ShortcutCommand[] = [
      { shortcut: "settings", shortcutScope: "global", run: onSettings },
      { shortcut: "undoLast", shortcutScope: "global", run: onUndo },
      { shortcut: "newFolder", shortcutScope: "global", run: onNewFolder },
    ];
    renderHook(() => useCommandShortcuts(commands));

    const input = document.createElement("input");
    document.body.appendChild(input);
    try {
      const undoEvent = new KeyboardEvent("keydown", {
        key: "z",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      input.dispatchEvent(undoEvent);
      expect(undoEvent.defaultPrevented).toBe(false);
      expect(onUndo).not.toHaveBeenCalled();

      const altNEvent = new KeyboardEvent("keydown", {
        key: "n",
        altKey: true,
        bubbles: true,
        cancelable: true,
      });
      input.dispatchEvent(altNEvent);
      expect(altNEvent.defaultPrevented).toBe(false);
      expect(onNewFolder).not.toHaveBeenCalled();

      const settingsEvent = new KeyboardEvent("keydown", {
        key: ",",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      input.dispatchEvent(settingsEvent);
      expect(settingsEvent.defaultPrevented).toBe(true);
      expect(onSettings).toHaveBeenCalledOnce();
    } finally {
      input.remove();
    }
  });

  it("ignores keys under scroll lock and honors ignoreEvent", () => {
    const run = vi.fn<() => void>();
    const commands: ShortcutCommand[] = [
      { shortcut: "deleteSelection", shortcutScope: "local", run },
    ];
    const ignoreEvent = vi.fn<(event: KeyboardEvent) => boolean>(() => true);

    const initialProps: { ignore?: (event: KeyboardEvent) => boolean } = { ignore: ignoreEvent };
    const { rerender } = renderHook(
      ({ ignore }) => useCommandShortcuts(commands, { scope: "local", ignoreEvent: ignore }),
      { initialProps },
    );

    const ignored = new KeyboardEvent("keydown", {
      key: "Delete",
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(ignored);
    expect(ignored.defaultPrevented).toBe(false);
    expect(run).not.toHaveBeenCalled();

    rerender({ ignore: undefined });
    const lock = acquireScrollLock("dialog-open");
    try {
      fireEvent.keyDown(window, { key: "Delete" });
      expect(run).not.toHaveBeenCalled();
    } finally {
      releaseScrollLock(lock);
    }

    fireEvent.keyDown(window, { key: "Delete" });
    expect(run).toHaveBeenCalledOnce();
  });
});
