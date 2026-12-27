import { describe, expect, it } from "vite-plus/test";
import { SHORTCUTS, type KeyChord } from "@/shared/lib/shortcuts";
import { SHORTCUT_LIST, VIDEO_EDITOR_SHORTCUT_LIST, type ShortcutListGroup } from "./shortcutList";

function keysOf(list: readonly ShortcutListGroup[]): Set<KeyChord> {
  return new Set(list.flatMap((group) => group.rows.flatMap((row) => [...row.chords])));
}

function namedTwice(list: readonly ShortcutListGroup[]): string[] {
  return list.flatMap(({ title, rows }) => {
    const labels = rows.map((row) => row.label);
    return labels
      .filter((label, index) => labels.indexOf(label) !== index)
      .map((label) => `${title}: ${label}`);
  });
}

describe("SHORTCUT_LIST", () => {
  it("shows every key of every shortcut outside the video editor", () => {
    const listed = keysOf(SHORTCUT_LIST);
    const missing = Object.entries(SHORTCUTS)
      .filter(([, shortcut]) => shortcut.group !== "videoEditor")
      .filter(([, shortcut]) => shortcut.chords.some((chord) => !listed.has(chord)))
      .map(([id]) => id);

    expect(missing).toEqual([]);
  });

  it("names each action once within its place", () => {
    expect(namedTwice(SHORTCUT_LIST)).toEqual([]);
  });
});

describe("VIDEO_EDITOR_SHORTCUT_LIST", () => {
  // One key each keeps the list to one page.
  it("shows the first key of every shortcut of the video editor", () => {
    const listed = keysOf(VIDEO_EDITOR_SHORTCUT_LIST);
    const missing = Object.entries(SHORTCUTS)
      .filter(([, shortcut]) => shortcut.group === "videoEditor")
      .filter(([, shortcut]) => !listed.has(shortcut.chords[0]))
      .map(([id]) => id);

    expect(missing).toEqual([]);
  });

  it("names each action once within its place", () => {
    expect(namedTwice(VIDEO_EDITOR_SHORTCUT_LIST)).toEqual([]);
  });
});
