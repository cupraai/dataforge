import { describe, expect, it } from "vite-plus/test";
import {
  ariaKeyShortcuts,
  formatChord,
  formatShortcut,
  matchesChord,
  matchesShortcut,
  pressedDigit,
  SHORTCUTS,
} from "./shortcuts";

function keydown(init: KeyboardEventInit): KeyboardEvent {
  return new KeyboardEvent("keydown", init);
}

describe("matchesChord", () => {
  it("treats Ctrl and Cmd as the same modifier", () => {
    const chord = { key: "p", mod: true };

    expect(matchesChord(keydown({ key: "p", ctrlKey: true }), chord)).toBe(true);
    expect(matchesChord(keydown({ key: "p", metaKey: true }), chord)).toBe(true);
    expect(matchesChord(keydown({ key: "p" }), chord)).toBe(false);
  });

  it("requires the other modifiers to match exactly", () => {
    const chord = { key: "p", mod: true };

    expect(matchesChord(keydown({ key: "p", ctrlKey: true, altKey: true }), chord)).toBe(false);
    expect(matchesChord(keydown({ key: "P", ctrlKey: true, shiftKey: true }), chord)).toBe(false);
  });

  it("matches letters by physical key on a non-Latin layout", () => {
    expect(
      matchesChord(keydown({ key: "з", code: "KeyP", ctrlKey: true }), { key: "p", mod: true }),
    ).toBe(true);
  });

  it("matches the letter typed, not its position, on a Latin layout that moves letters", () => {
    // German QWERTZ: the key labelled Z sits where QWERTY has Y, and the other way round.
    const ctrlZ = keydown({ key: "z", code: "KeyY", ctrlKey: true });
    const ctrlY = keydown({ key: "y", code: "KeyZ", ctrlKey: true });

    expect(matchesShortcut(ctrlZ, SHORTCUTS.editorUndo)).toBe(true);
    expect(matchesShortcut(ctrlZ, SHORTCUTS.editorRedo)).toBe(false);
    expect(matchesShortcut(ctrlY, SHORTCUTS.editorRedo)).toBe(true);
    expect(matchesShortcut(ctrlY, SHORTCUTS.editorUndo)).toBe(false);
  });

  it("matches digits by position on a layout whose digit row types symbols", () => {
    // French AZERTY: the 1 key types & unless Shift is held.
    const chord = { key: "1", mod: true };

    expect(matchesChord(keydown({ key: "&", code: "Digit1", ctrlKey: true }), chord)).toBe(true);
    expect(matchesChord(keydown({ key: "1", code: "Numpad1", ctrlKey: true }), chord)).toBe(true);
    expect(matchesChord(keydown({ key: "&", code: "Digit2", ctrlKey: true }), chord)).toBe(false);
  });

  it("tells a shifted digit chord from the plain one on any layout", () => {
    const plain = { key: "1", mod: true };
    const shifted = { key: "1", mod: true, shift: true };
    // US and QWERTZ type ! for Shift+1; AZERTY types the digit itself.
    const usShifted = keydown({ key: "!", code: "Digit1", ctrlKey: true, shiftKey: true });
    const azertyShifted = keydown({ key: "1", code: "Digit1", ctrlKey: true, shiftKey: true });

    for (const event of [usShifted, azertyShifted]) {
      expect(matchesChord(event, shifted)).toBe(true);
      expect(matchesChord(event, plain)).toBe(false);
    }
    expect(matchesChord(keydown({ key: "1", code: "Digit1", ctrlKey: true }), shifted)).toBe(false);
  });

  it("leaves Shift to the layout for printable symbols", () => {
    expect(matchesChord(keydown({ key: "?", shiftKey: true }), { key: "?" })).toBe(true);
    expect(matchesChord(keydown({ key: "/", shiftKey: true }), { key: "/" })).toBe(true);
  });

  it("takes a symbol typed with AltGr, which Windows reports as Ctrl+Alt, as unmodified", () => {
    // German QWERTZ types [ as AltGr+8.
    const altGr = { key: "[", ctrlKey: true, altKey: true, modifierAltGraph: true };

    expect(matchesShortcut(keydown(altGr), SHORTCUTS.fillBrushSize)).toBe(true);
    expect(matchesChord(keydown({ ...altGr, modifierAltGraph: false }), { key: "[" })).toBe(false);
    expect(matchesChord(keydown({ ...altGr, key: "q" }), { key: "q" })).toBe(false);
  });

  it("takes a symbol typed with a Mac's Option as unmodified, but not a letter", () => {
    // German Mac layout: Option+5 types [.
    expect(matchesShortcut(keydown({ key: "[", altKey: true }), SHORTCUTS.fillBrushSize)).toBe(
      true,
    );
    expect(matchesChord(keydown({ key: "b", altKey: true }), { key: "b" })).toBe(false);
  });

  it("still holds Shift to account for named keys", () => {
    expect(
      matchesChord(keydown({ key: "ArrowUp", altKey: true, shiftKey: true }), {
        key: "ArrowUp",
        alt: true,
      }),
    ).toBe(false);
  });
});

describe("matchesShortcut", () => {
  it("accepts any of the shortcut's chords", () => {
    expect(matchesShortcut(keydown({ key: "f", ctrlKey: true }), SHORTCUTS.search)).toBe(true);
    expect(matchesShortcut(keydown({ key: "/" }), SHORTCUTS.search)).toBe(true);
    expect(matchesShortcut(keydown({ key: "k", ctrlKey: true }), SHORTCUTS.search)).toBe(false);
  });
});

describe("formatChord", () => {
  it("spells modifiers and keys for Windows and Linux", () => {
    expect(formatChord({ key: "p", mod: true }, false)).toEqual(["Ctrl", "P"]);
    expect(formatChord({ key: "ArrowUp", alt: true }, false)).toEqual(["Alt", "↑"]);
    expect(formatChord({ key: "Escape" }, false)).toEqual(["Esc"]);
  });

  it("uses the macOS symbols there", () => {
    expect(formatChord({ key: "p", mod: true }, true)).toEqual(["⌘", "P"]);
    expect(formatChord({ key: "Backspace", mod: true }, true)).toEqual(["⌘", "⌫"]);
  });

  it("names a group of keys on one cap", () => {
    expect(formatChord({ key: "Arrows", shift: true }, false)).toEqual(["Shift", "Arrows"]);
    expect(formatChord({ key: "Tools" }, false)).toEqual(["1–7"]);
  });
});

describe("formatShortcut", () => {
  it("joins chords for plain-text hints", () => {
    expect(formatShortcut(SHORTCUTS.search, false)).toBe("Ctrl+F / /");
    expect(formatShortcut(SHORTCUTS.commandPalette, true)).toBe("⌘P");
  });
});

describe("ariaKeyShortcuts", () => {
  it("lists Control and Meta for a mod chord", () => {
    expect(ariaKeyShortcuts(SHORTCUTS.commandPalette)).toBe("Control+P Meta+P");
  });

  it("lists every chord", () => {
    expect(ariaKeyShortcuts(SHORTCUTS.deleteSelection)).toBe("Delete Backspace");
    expect(ariaKeyShortcuts(SHORTCUTS.parentFolder)).toBe("Alt+ArrowUp");
  });
});

describe("the Digits chord", () => {
  it("matches 1 to 9, by position on layouts that type symbols there", () => {
    expect(matchesShortcut(keydown({ key: "3", code: "Digit3" }), SHORTCUTS.pickKeeper)).toBe(true);
    expect(matchesShortcut(keydown({ key: "&", code: "Digit1" }), SHORTCUTS.pickKeeper)).toBe(true);
    expect(matchesShortcut(keydown({ key: "0", code: "Digit0" }), SHORTCUTS.pickKeeper)).toBe(
      false,
    );
    expect(pressedDigit(keydown({ key: '"', code: "Digit3" }))).toBe(3);
  });

  it("reads as one range and announces every digit", () => {
    expect(formatShortcut(SHORTCUTS.pickKeeper, false)).toBe("1–9");
    expect(ariaKeyShortcuts(SHORTCUTS.pickKeeper)).toBe("1 2 3 4 5 6 7 8 9");
  });
});
