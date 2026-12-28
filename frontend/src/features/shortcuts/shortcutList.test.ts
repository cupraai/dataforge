import { describe, expect, it } from "vite-plus/test";
import { SHORTCUTS, type KeyChord } from "@/shared/lib/shortcuts";
import {
  SHORTCUT_LIST,
  STUDIO_SHORTCUT_LIST,
  VIDEO_EDITOR_SHORTCUT_LIST,
  type ShortcutListGroup,
} from "./shortcutList";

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
  it("shows every key of every shortcut outside the project editors", () => {
    const listed = keysOf(SHORTCUT_LIST);
    const missing = Object.entries(SHORTCUTS)
      .filter(([, { group }]) => group !== "videoEditor" && group !== "studio")
      .filter(([, shortcut]) => shortcut.chords.some((chord) => !listed.has(chord)))
      .map(([id]) => id);

    expect(missing).toEqual([]);
  });

  it("names each action once within its place", () => {
    expect(namedTwice(SHORTCUT_LIST)).toEqual([]);
  });
});

describe.each([
  ["videoEditor", VIDEO_EDITOR_SHORTCUT_LIST],
  ["studio", STUDIO_SHORTCUT_LIST],
])("the shortcut list of %s", (group, list) => {
  // One key each keeps the list to one page.
  it("shows the first key of every shortcut of its editor", () => {
    const listed = keysOf(list);
    const missing = Object.entries(SHORTCUTS)
      .filter(([, shortcut]) => shortcut.group === group)
      .filter(([, shortcut]) => !listed.has(shortcut.chords[0]))
      .map(([id]) => id);

    expect(missing).toEqual([]);
  });

  it("names each action once within its place", () => {
    expect(namedTwice(list)).toEqual([]);
  });
});
