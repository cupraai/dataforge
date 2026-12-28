import { describe, expect, it } from "vite-plus/test";
import { makeItem } from "@/test/galleryItemDialog";
import { makePreset, makePrompt, makeReference, makeStory } from "@/test/studio";
import { mapRequest } from "./mapRequest";
import { presetSlots } from "./slots";

describe("mapRequest", () => {
  const files = new Map(["mara.png", "style.png"].map((name) => [name, makeItem(name)]));
  const groups = presetSlots(makePreset({ source_kind: "image" }));
  const story = makeStory({
    shared_text: "Flat gouache.",
    workflows: [
      {
        id: "w1",
        preset: "story_refs",
        inputs: { Steps: 30, Seed: 1 },
        per_prompt: ["Seed"],
        mentions: "tag",
      },
    ],
    references: [
      makeReference("mara", "Mara"),
      makeReference("style", "Style", { in_every_prompt: true }),
      makeReference("gone", "Gone"),
    ],
  });
  const [workflow] = story.workflows;

  it("asks for the workflow as the prompt runs it", () => {
    const prompt = makePrompt("p", {
      text: "@Mara at the quay.",
      references: { Input: "mara", "Image 1": "gone" },
      // Steps has no field on the prompts, so the value kept here does not count.
      inputs: { Seed: 7, Steps: 5 },
    });

    expect(mapRequest(story, prompt, workflow, groups, files)).toEqual({
      preset: "story_refs",
      mode: "generate",
      prompt_text: "@Mara at the quay.\n\nFlat gouache.",
      seed: 7,
      inputs: { Steps: 30 },
      start_path: files.get("mara.png")?.file.path,
      references: { "Image 2": files.get("style.png")?.file.path },
    });
  });

  it("asks for the shared settings while there is no prompt", () => {
    expect(mapRequest(story, undefined, workflow, groups, files)).toMatchObject({
      prompt_text: "Flat gouache.",
      seed: 1,
      references: {},
    });
  });
});
