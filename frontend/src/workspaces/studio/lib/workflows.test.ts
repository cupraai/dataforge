import { describe, expect, it } from "vite-plus/test";
import { makePreset, makePrompt, makeReference, makeStory } from "@/test/studio";
import type { OpenWorkflow } from "./openWorkflow";
import { presetSettings } from "./settings";
import { presetSlots } from "./slots";
import {
  addWorkflow,
  intoWorkflow,
  lostOnTheWay,
  moveIntoWorkflow,
  newWorkflow,
  promptsPerWorkflow,
} from "./workflows";

const references = [
  makeReference("mara", "Mara"),
  makeReference("tomas", "Tomas"),
  makeReference("harbor", "Harbor"),
  makeReference("push", "Push in", { kind: "video", file: "push.mp4" }),
];

function openWith(loaders: { name: string; kind: "image" | "video" }[]): OpenWorkflow {
  const preset = makePreset({ name: "frames", references: loaders });
  const workflow = { ...newWorkflow(preset), id: "w2" };
  return {
    workflow,
    preset,
    groups: presetSlots(preset),
    settings: presetSettings(preset),
  };
}

const prompt = makePrompt("p1", {
  text: "@Mara and @Tomas.",
  inputs: { Seed: 7 },
  references: { "Image 1": "mara", "Image 3": "tomas", "Video 1": "push" },
});

describe("a prompt that another workflow takes over", () => {
  it("keeps the slots that are there too, and puts the rest where there is room", () => {
    const open = openWith([
      { name: "First frame", kind: "image" },
      { name: "Image 1", kind: "image" },
      { name: "Image 2", kind: "image" },
      { name: "Video 1", kind: "video" },
    ]);

    expect(intoWorkflow(prompt, open, references)).toEqual({
      ...prompt,
      workflow_id: "w2",
      references: { "Image 1": "mara", "First frame": "tomas", "Video 1": "push" },
    });
    expect(lostOnTheWay([prompt], open, references)).toEqual([]);
  });

  it("loses what the other one has no slot for", () => {
    const open = openWith([{ name: "Image 1", kind: "image" }]);
    const into = intoWorkflow(prompt, open, references);

    expect(into.references).toEqual({ "Image 1": "mara" });
    expect(lostOnTheWay([prompt], open, references).map(({ name }) => name)).toEqual([
      "Tomas",
      "Push in",
    ]);
  });

  it("does not put a reference into a slot of the same name for another kind", () => {
    const open = openWith([
      { name: "Image 1", kind: "video" },
      { name: "Picture", kind: "image" },
    ]);
    expect(intoWorkflow(prompt, open, references).references).toEqual({
      "Image 1": "push",
      Picture: "mara",
    });
  });

  it("keeps everything while the other one's preset is gone", () => {
    const open = { ...openWith([]), preset: null };
    expect(intoWorkflow(prompt, open, references)).toEqual({ ...prompt, workflow_id: "w2" });
  });
});

describe("the workflows of a story", () => {
  it("count their prompts, as only an unused one can go", () => {
    const open = openWith([{ name: "Image 1", kind: "image" }]);
    const story = addWorkflow(open.workflow)(
      makeStory({ references, items: [prompt, makePrompt("p2")] }),
    );
    expect([...promptsPerWorkflow(story)]).toEqual([
      ["w1", 2],
      ["w2", 0],
    ]);
    const moved = moveIntoWorkflow(new Set(["p2"]), open)(story);
    expect([...promptsPerWorkflow(moved).values()]).toEqual([1, 1]);
  });
});
