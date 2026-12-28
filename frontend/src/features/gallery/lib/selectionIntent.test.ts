import { describe, expect, it } from "vite-plus/test";
import { selectionIntentFor } from "./selectionIntent";

const click = (modifiers: Partial<MouseEvent> = {}) => ({
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  ...modifiers,
});

describe("selectionIntentFor", () => {
  it("opens the item on a plain click outside selection mode", () => {
    expect(selectionIntentFor(click(), false)).toBe("open");
  });

  it("toggles on a plain click inside selection mode", () => {
    expect(selectionIntentFor(click(), true)).toBe("toggle");
  });

  it("toggles on Ctrl+click without needing selection mode first", () => {
    expect(selectionIntentFor(click({ ctrlKey: true }), false)).toBe("toggle");
  });

  it("treats Cmd+click the same, for macOS", () => {
    expect(selectionIntentFor(click({ metaKey: true }), false)).toBe("toggle");
  });

  it("extends on Shift+click without needing selection mode first", () => {
    expect(selectionIntentFor(click({ shiftKey: true }), false)).toBe("range");
  });

  it("lets Shift win over Ctrl", () => {
    expect(selectionIntentFor(click({ shiftKey: true, ctrlKey: true }), true)).toBe("range");
  });
});
