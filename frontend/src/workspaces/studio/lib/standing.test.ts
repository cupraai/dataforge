import { describe, expect, it } from "vite-plus/test";
import type { StudioTakesResponse } from "@/shared/types";
import { makePart, makePreset, makePrompt, makeStory, makeTake } from "@/test/studio";
import type { OpenWorkflow } from "./openWorkflow";
import { presetSettings } from "./settings";
import { presetSlots } from "./slots";
import { chooseTake, createStateReader, passesFilter, tallyOf, usualSeconds } from "./standing";
import { editPrompt, promptsOf, type Story } from "./story";

const preset = makePreset();
const story = makeStory({
  items: [
    makePrompt("empty"),
    makePrompt("new", { text: "A quay." }),
    makePart("night"),
    makePrompt("done", { text: "A storm." }),
    makePrompt("failed", { text: "A lamp." }),
    makePrompt("waiting", { text: "A key." }),
    makePrompt("running", { text: "A boat." }),
  ],
});
const promptOf = (from: Story, id: string) => promptsOf(from).find((prompt) => prompt.id === id)!;
const takes = [1, 2].map((number) => makeTake(promptOf(story, "done"), number));
const render = { project_path: "x", run_id: "r", started_at: null, step: null, steps: null };
const found: StudioTakesResponse = {
  folder: "x",
  takes,
  references: {},
  failures: [{ prompt_id: "failed", message: "Out of memory", failed_at: "2026-01-02T10:00:00Z" }],
  renders: [
    { ...render, prompt_id: "running", running: true },
    { ...render, prompt_id: "waiting", running: false },
  ],
};

const workflowsOf = ({ workflows }: Story): ReadonlyMap<string, OpenWorkflow> =>
  new Map(
    workflows.map((workflow) => [
      workflow.id,
      { workflow, preset, groups: presetSlots(preset), settings: presetSettings(preset) },
    ]),
  );
const workflows = workflowsOf(story);
const files = new Map();

describe("where a prompt stands", () => {
  it("goes from its text over its place in line to its take", () => {
    const states = createStateReader()({ story, workflows, files, found });

    expect(Object.fromEntries([...states].map(([id, { standing }]) => [id, standing]))).toEqual({
      empty: "unwritten",
      new: "new",
      done: "ready",
      failed: "failed",
      waiting: "waiting",
      running: "rendering",
    });
    expect(states.get("done")).toMatchObject({ take: takes[1], takes });
    expect(states.get("failed")?.failure).toBe("Out of memory");
    expect(states.get("waiting")?.place).toBe(1);
  });

  it("names what an edit changed, and nothing once it is taken back", () => {
    const read = createStateReader();
    const edited = editPrompt("done", (prompt) => ({ ...prompt, text: "A storm at night." }))(
      story,
    );

    expect(read({ story: edited, workflows, files, found }).get("done")).toMatchObject({
      standing: "changed",
      changed: ["Prompt"],
    });
    expect(read({ story, workflows, files, found }).get("done")?.standing).toBe("ready");
  });

  it("keeps the state of every prompt an edit does not touch", () => {
    const read = createStateReader();
    const before = read({ story, workflows, files, found });
    const edited = editPrompt("new", (prompt) => ({ ...prompt, text: "A quay at dawn." }))(story);
    const after = read({ story: edited, workflows, files, found: { ...found } });

    const kept = [...after].filter(([id, state]) => before.get(id) === state).map(([id]) => id);
    expect(kept).toEqual(["empty", "done", "failed", "waiting", "running"]);
  });

  it("does not call a take changed while nobody knows its preset", () => {
    const [[id, open]] = workflows;
    const gone = new Map([[id, { ...open, preset: null }]]);
    const edited = editPrompt("done", (prompt) => ({ ...prompt, text: "Other." }))(story);

    const states = createStateReader()({ story: edited, workflows: gone, files, found });
    expect(states.get("done")?.standing).toBe("ready");
  });
});

describe("the take on show", () => {
  const read = (from: Story, all = takes) =>
    createStateReader()({ story: from, workflows, files, found: { ...found, takes: all } }).get(
      "done",
    )?.take?.number;

  it("is the one picked, until there is a newer one", () => {
    const picked = chooseTake("done", takes[0], takes)(story);

    expect(read(story)).toBe(2);
    expect(read(picked)).toBe(1);
    expect(read(picked, [...takes, makeTake(promptOf(story, "done"), 3)])).toBe(3);
    expect(promptOf(chooseTake("done", takes[1], takes)(picked), "done").chosen_take).toBeNull();
  });
});

describe("the list's filter", () => {
  it("counts what is in line as still to render, and leaves out what has no text", () => {
    const states = createStateReader()({ story, workflows, files, found });
    const shown = (filter: "open" | "ready") =>
      [...states].filter(([, state]) => passesFilter(filter, state)).map(([id]) => id);

    expect(shown("open")).toEqual(["new", "failed", "waiting", "running"]);
    expect(shown("ready")).toEqual(["done"]);
  });
});

describe("part tally", () => {
  it("counts only listed prompts whose workflow has a preset toward toRender", () => {
    const [w1] = story.workflows;
    const mixedStory = makeStory({
      workflows: [w1, { ...w1, id: "w2", preset: "gone" }],
      items: [
        makePrompt("ok", { workflow_id: "w1", text: "A quay." }),
        makePrompt("missing", { workflow_id: "w2", text: "A fog." }),
        makePrompt("ready", { workflow_id: "w2", text: "A storm." }),
      ],
    });
    const mixedWorkflows = new Map<string, OpenWorkflow>([
      [
        "w1",
        {
          workflow: mixedStory.workflows[0],
          preset,
          groups: presetSlots(preset),
          settings: presetSettings(preset),
        },
      ],
      ["w2", { workflow: mixedStory.workflows[1], preset: null, groups: [], settings: [] }],
    ]);
    const readyTake = makeTake(promptOf(mixedStory, "ready"), 1);
    readyTake.item.file.duration = 4.6;
    const mixedFound: StudioTakesResponse = {
      folder: "x",
      takes: [readyTake],
      references: {},
      failures: [],
      renders: [],
    };
    const states = createStateReader()({
      story: mixedStory,
      workflows: mixedWorkflows,
      files,
      found: mixedFound,
    });
    const partPrompts = promptsOf(mixedStory);

    expect(tallyOf(partPrompts, states, mixedWorkflows, false)).toEqual({
      count: 3,
      toRender: 0,
      seconds: 5,
    });
    expect(tallyOf(partPrompts, states, mixedWorkflows, true)).toEqual({
      count: 3,
      toRender: 1,
      seconds: 5,
    });
    const allMissing = new Map(
      [...mixedWorkflows].map(([id, open]) => [id, { ...open, preset: null }]),
    );
    expect(tallyOf(partPrompts, states, allMissing, true)).toEqual({
      count: 3,
      toRender: 0,
      seconds: 5,
    });
  });
});

describe("how long a render usually takes", () => {
  it("is the middle of the latest takes with the same preset", () => {
    const prompt = promptOf(story, "done");
    const timed = [300, 50, 60, 70, 80, 90].map((seconds, index) =>
      makeTake(prompt, index + 1, { seconds }),
    );
    const other = makeTake(prompt, 7, { seconds: 999, recipe: { preset: "other" } });

    expect(usualSeconds([...timed, other], "story_refs")).toBe(70);
    expect(usualSeconds([other], "story_refs")).toBeNull();
  });
});
