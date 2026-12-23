import { describe, expect, it } from "vite-plus/test";
import { SHORTCUTS, type KeyChord } from "@/shared/lib/shortcuts";
import { SHORTCUT_LIST } from "./shortcutList";

describe("SHORTCUT_LIST", () => {
  it("shows every key of every shortcut outside the video editor", () => {
    const listed = new Set<KeyChord>(
      SHORTCUT_LIST.flatMap((group) => group.rows.flatMap((row) => [...row.chords])),
    );
    const missing = Object.entries(SHORTCUTS)
      .filter(([, shortcut]) => shortcut.group !== "videoEditor")
      .filter(([, shortcut]) => shortcut.chords.some((chord) => !listed.has(chord)))
      .map(([id]) => id);

    expect(missing).toEqual([]);
  });

  it("names each action once within its place", () => {
    const twice = SHORTCUT_LIST.flatMap(({ title, rows }) => {
      const labels = rows.map((row) => row.label);
      return labels
        .filter((label, index) => labels.indexOf(label) !== index)
        .map((label) => `${title}: ${label}`);
    });
    expect(twice).toEqual([]);
  });
});
