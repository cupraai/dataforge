import { describe, expect, it } from "vite-plus/test";
import { makePreset, makePrompt, makeReference, makeStory } from "@/test/studio";
import {
  closeGap,
  emptySlot,
  filledSlots,
  plugAnywhere,
  plugIn,
  presetSlots,
  referenceUses,
  removeReference,
  usedSlots,
  whyNotPlugged,
} from "./slots";
import { promptsOf } from "./story";

const groups = presetSlots(makePreset());
const [images] = groups;
const mara = makeReference("mara", "Mara");
const tomas = makeReference("tomas", "Tomas");
const style = makeReference("style", "Gouache", { in_every_prompt: true });
const bell = makeReference("bell", "Bell", { kind: "audio", file: "bell.wav" });

const shown = (...rows: Parameters<typeof filledSlots>) =>
  filledSlots(...rows)[0].map((slot) => slot && `${slot.reference.id}${slot.own ? "" : "*"}`);

describe("presetSlots", () => {
  it("lines numbered loaders up and leaves the others a slot of their own", () => {
    const slots = presetSlots(
      makePreset({
        source_kind: "image",
        references: [
          { name: "Image 1", kind: "image" },
          { name: "Image 3", kind: "image" },
          { name: "Last frame", kind: "image" },
          { name: "Audio 1", kind: "audio" },
        ],
      }),
    );

    expect(slots.map(({ name, slots: own }) => [name, own.map(({ number }) => number)])).toEqual([
      ["Start image", [null]],
      ["Image", [1, 3]],
      ["Last frame", [null]],
      ["Audio", [1]],
    ]);
  });
});

describe("a prompt's slots", () => {
  const pair = makePrompt("p", { references: { "Image 1": "mara", "Image 2": "tomas" } });

  it("keep their numbers when one is emptied, until the gap is closed", () => {
    const gap = emptySlot(pair, images, 0);

    expect(shown(gap, groups, [mara, tomas])).toEqual([null, "tomas"]);
    expect(closeGap(gap, images, 0).references).toEqual({ "Image 1": "tomas" });
  });

  it("trade places when one is put where another stands", () => {
    expect(plugIn(pair, images, 0, "tomas").references).toEqual({
      "Image 1": "tomas",
      "Image 2": "mara",
    });
    expect(plugIn(pair, images, 2, "mara").references).toEqual({
      "Image 2": "tomas",
      "Image 3": "mara",
    });
  });

  it("are filled behind the last one, and in a gap only when nothing else is left", () => {
    const second = makePrompt("p", { references: { "Image 2": "tomas" } });
    const third = makePrompt("p", { references: { "Image 2": "tomas", "Image 3": "style" } });

    expect(plugAnywhere(second, groups, mara).references["Image 3"]).toBe("mara");
    expect(plugAnywhere(third, groups, mara).references["Image 1"]).toBe("mara");
  });

  it("take a reference for every prompt behind the prompt's own", () => {
    expect(shown(pair, groups, [style, mara, tomas])).toEqual(["mara", "tomas", "style*"]);
    expect(shown(makePrompt("p"), groups, [style])).toEqual(["style*"]);
    const own = makePrompt("p", { references: { "Image 2": "style" } });
    expect(shown(own, groups, [style])).toEqual([null, "style"]);
  });

  it("say why a reference does not go in", () => {
    const full = plugAnywhere(pair, groups, makeReference("pip", "Pip"));
    const harbor = makeReference("harbor", "Harbor");
    const stills = presetSlots(makePreset({ references: [{ name: "Image 1", kind: "image" }] }));

    expect(plugAnywhere(full, groups, harbor)).toBe(full);
    expect(whyNotPlugged(full, groups, harbor, "story_refs")).toBe(
      "story_refs takes 3 images at most.",
    );
    expect(plugAnywhere(pair, groups, mara)).toBe(pair);
    expect(whyNotPlugged(pair, groups, mara, "story_refs")).toBe("Mara is plugged in already.");
    expect(whyNotPlugged(pair, stills, bell, "stills")).toBe("stills takes no audio files.");
  });

  it("stay on screen without the preset, as far as they are in use", () => {
    const story = makeStory({
      references: [mara, bell],
      items: [makePrompt("p", { references: { "Image 10": "mara", "Audio 1": "bell" } })],
    });

    expect(usedSlots(story, "w1").map(({ name, kind }) => [name, kind])).toEqual([
      ["Audio", "audio"],
      ["Image", "image"],
    ]);
    expect(usedSlots(story, "other")).toEqual([]);
  });

  it("tell which prompts use a reference, also one that joins them all", () => {
    const story = makeStory({
      references: [mara, tomas, style],
      items: [pair, makePrompt("q", { references: { "Image 3": "mara", "Last frame": "tomas" } })],
    });

    expect(referenceUses(story, () => groups)).toEqual(
      new Map([
        ["mara", [1, 2]],
        ["tomas", [1]],
        ["style", [1, 2]],
      ]),
    );
  });

  it("are left empty by a reference that leaves the project", () => {
    const story = makeStory({ references: [mara, tomas], items: [pair, makePrompt("q")] });
    const changed = removeReference("mara")(story);

    expect(changed.references).toEqual([tomas]);
    expect(promptsOf(changed)[0].references).toEqual({ "Image 2": "tomas" });
    expect(changed.items[1]).toBe(story.items[1]);
  });
});
