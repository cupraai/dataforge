import { describe, expect, it, vi } from "vite-plus/test";
import type { StudioProject, StudioTake } from "@/shared/types";
import { makePreset, makePrompt, makeReference, makeStory, makeTake } from "@/test/studio";
import type { StudioContextValue } from "@/workspaces/studio/hooks/studioContext";
import { presetSettings } from "./settings";
import { presetSlots } from "./slots";
import { promptsOf } from "./story";
import { goBackTo, keepsSeed, makeReference as referTo, takeFile, toggleSeed } from "./takes";

const mara = makeReference("mara", "Mara");
const harbor = makeReference("harbor", "Harbor");

/** The open project as the functions see it, with a story that takes their edits. */
function studioWith(patch: Partial<StudioProject>) {
  let story = makeStory({ references: [mara, harbor], ...patch });
  const preset = makePreset();
  const [workflow] = story.workflows;
  const open = {
    workflow,
    preset,
    groups: presetSlots(preset),
    settings: presetSettings(preset),
  };
  const edit = vi.fn<StudioContextValue["editor"]["edit"]>((change) => {
    story = change(story);
  });
  const say = vi.fn<StudioContextValue["say"]>();
  const studio = {
    editor: { read: () => story, edit },
    files: new Map(),
    references: story.references,
    workflows: new Map([[workflow.id, open]]),
    say,
  } as unknown as StudioContextValue;
  return {
    studio,
    open,
    say,
    prompt: () => promptsOf(story)[0],
    story: () => story,
    told: () => edit.mock.lastCall?.[1]?.done,
  };
}

const quay = makePrompt("quay", { title: "The quay", text: "A quay." });

describe("a take's seed", () => {
  it("is kept on the prompt, which gets the field for it, and let go again", () => {
    const [workflow] = makeStory().workflows;
    const { studio, open, prompt, story } = studioWith({
      items: [quay],
      workflows: [{ ...workflow, per_prompt: [] }],
    });
    const take = makeTake(quay, 1, { seed: 7 });

    toggleSeed(studio, prompt(), open, take);
    expect(prompt().inputs).toEqual({ Seed: 7 });
    expect(story().workflows[0].per_prompt).toEqual(["Seed"]);

    const now = { ...open, workflow: story().workflows[0] };
    expect(keepsSeed(prompt(), now, take)).toBe(true);
    toggleSeed(studio, prompt(), now, take);
    expect(prompt().inputs).toEqual({});
  });
});

describe("a take as a reference", () => {
  it("is named after its prompt, apart from the others, and found in the folder of takes", () => {
    const taken = makeReference("other", "the quay 2");
    const { studio, story } = studioWith({ items: [quay], references: [taken] });
    const take = makeTake(quay, 2);
    take.item.file.path = "C:\\media\\Harbor nights\\01_the_quay_take2.png";

    referTo(studio, quay, take);

    expect(takeFile(take)).toBe("Harbor nights/01_the_quay_take2.png");
    expect(story().references[1]).toMatchObject({
      name: "The quay 2 2",
      kind: "image",
      file: "Harbor nights/01_the_quay_take2.png",
    });
  });
});

describe("going back to a take's prompt", () => {
  const before = (patch: Partial<StudioTake["recipe"]> = {}) =>
    makeTake(quay, 3, {
      seed: 7,
      recipe: {
        text: "@mara by @harbor.",
        references: { "Image 2": { id: "mara", name: "Mara", file: "mara.png" } },
        inputs: { Length: 8, Steps: 20 },
        ...patch,
      },
      prompt: {
        text: "@Mara by @Harbor, past @Pip.",
        names: { mara: "Mara", harbor: "Harbor", pip: "Pip" },
        references: { "Image 2": "mara", "Image 3": "pip" },
      },
    });
  const items = [makePrompt("quay", { text: "Something else.", inputs: { Length: 2, Seed: 3 } })];
  const workflows = makeStory().workflows.map((entry) => ({
    ...entry,
    per_prompt: ["Seed", "Length"],
  }));

  it("brings back its text, references and settings, by the names they have now", () => {
    const references = [{ ...mara, name: "Mara Lind" }, harbor];
    const { studio, prompt } = studioWith({ items, workflows, references });

    goBackTo(studio, prompt(), before());

    // One that is gone since stays as it was written.
    expect(prompt()).toMatchObject({
      text: "@Mara Lind by @Harbor, past @Pip.",
      references: { "Image 2": "mara" },
      inputs: { Length: 8 },
    });
    expect(prompt().inputs).not.toHaveProperty("Seed");
  });

  it("leaves a seed alone that was kept from the take", () => {
    const { studio, prompt } = studioWith({
      items: [makePrompt("quay", { text: "Something else.", inputs: { Seed: 7 } })],
      workflows,
    });
    goBackTo(studio, prompt(), before());
    expect(prompt().inputs).toEqual({ Seed: 7, Length: 8 });
  });

  it("says what is still different, as all prompts share it", () => {
    const { studio, prompt, told } = studioWith({
      items,
      workflows: workflows.map((entry) => ({ ...entry, inputs: { Steps: 30 } })),
    });
    goBackTo(studio, prompt(), before({ text: "@mara by Harbor, past @Pip." }));
    expect(told()).toBe("The prompt is as it was for take 3. Still different: Steps.");
  });
});
