import { describe, expect, it } from "vite-plus/test";
import { makeItem } from "@/test/galleryItemDialog";
import { makePreset, makeReference, makeStory } from "@/test/studio";
import { newStory, promptsFromText } from "./newStory";
import {
  presetSettings,
  setOwn,
  setPerPrompt,
  setPreset,
  setShared,
  sharedFallback,
} from "./settings";
import { presetSlots } from "./slots";
import { promptsOf } from "./story";

describe("newStory", () => {
  it("takes the folder's files along as references, without its models", () => {
    const files = [
      makeItem("mara.png"),
      makeItem("Mara.webp"),
      makeItem("loop.gif", { file: { media_type: "gif" } }),
      makeItem("style.safetensors", { file: { media_type: "model" } }),
    ];
    const story = newStory({ name: "Harbor", preset: makePreset(), files });

    expect(story.references.map(({ name, kind, file }) => [name, kind, file])).toEqual([
      ["Mara", "image", "mara.png"],
      ["Mara 2", "image", "Mara.webp"],
      ["Loop", "video", "loop.gif"],
    ]);
  });

  it("sets length and seed on each prompt from the start", () => {
    const [workflow] = newStory({ name: "Harbor", preset: makePreset(), files: [] }).workflows;

    expect(workflow.preset).toBe("story_refs");
    expect(workflow.per_prompt).toEqual(["Length", "Seed"]);
  });
});

describe("promptsFromText", () => {
  it("makes a prompt of each paragraph and plugs in what it names", () => {
    const references = [
      makeReference("mara", "Mara"),
      makeReference("wind", "Wind", { kind: "audio", file: "wind.wav" }),
    ];
    const prompts = promptsFromText(
      "@Mara at the quay.\n\n  \nRain, @Wind and @mara.\n",
      "w1",
      presetSlots(makePreset()),
      references,
    );

    expect(prompts.map(({ text, references: plugged }) => [text, plugged])).toEqual([
      ["@Mara at the quay.", { "Image 1": "mara" }],
      ["Rain, @Wind and @mara.", { "Image 1": "mara", "Audio 1": "wind" }],
    ]);
  });
});

describe("settings", () => {
  const settings = presetSettings(makePreset());
  const story = makeStory({ items: promptsFromText("One", "w1", [], []) });

  it("offer the seed only where the preset takes one", () => {
    expect(settings.map(({ name }) => name)).toEqual(["Length", "Steps", "Seed"]);
    const without = presetSettings(makePreset({ accepts_generation_seed: false }));
    expect(without.map(({ name }) => name)).toEqual(["Length", "Steps"]);
  });

  it("fall back from the prompt to the shared value to the preset's own", () => {
    const [length] = settings;
    expect(sharedFallback(length, story.workflows[0])).toBe("5");

    const shared = setShared("w1", "Length", 8)(story);
    expect(sharedFallback(length, shared.workflows[0])).toBe("8");
    expect(setShared("w1", "Length", null)(shared).workflows[0].inputs).toEqual({});
  });

  it("keep a prompt's value while its field is put away", () => {
    const { id } = promptsOf(story)[0];
    const own = setOwn(id, "Steps", 30)(setPerPrompt("w1", "Steps", true)(story));
    const away = setPerPrompt("w1", "Steps", false)(own);

    expect(own.workflows[0].per_prompt).toEqual(["Seed", "Steps"]);
    expect(away.workflows[0].per_prompt).toEqual(["Seed"]);
    expect(promptsOf(away)[0].inputs).toEqual({ Steps: 30 });
  });

  it("keep their values under another preset", () => {
    const shared = setShared("w1", "Steps", 30)(story);
    const [workflow] = setPreset("w1", "other", settings)(shared).workflows;

    expect(workflow).toEqual({
      id: "w1",
      preset: "other",
      inputs: { Steps: 30 },
      per_prompt: ["Seed", "Length"],
      mentions: "tag",
    });
  });
});
