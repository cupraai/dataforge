import { describe, expect, it } from "vite-plus/test";
import { makePart, makePrompt, makeStory } from "@/test/studio";
import {
  duplicatePrompt,
  insertItems,
  moveBeside,
  movePart,
  moveToPart,
  promptsUnder,
  removeItem,
  removePartWithPrompts,
  sectionsOf,
  stepPart,
  stepPrompt,
  workflowAt,
  type Story,
} from "./story";

const story = makeStory({
  items: [
    makePrompt("p0"),
    makePart("a", "Arrival"),
    makePrompt("p1"),
    makePrompt("p2"),
    makePart("b", "Night"),
    makePrompt("p3"),
  ],
});

const order = (changed: Story) => changed.items.map((item) => item.id).join(" ");

describe("a story's order", () => {
  it("sorts prompts under the heading above them", () => {
    expect(sectionsOf(story).map(({ part, prompts }) => [part?.name, prompts.length])).toEqual([
      [undefined, 1],
      ["Arrival", 2],
      ["Night", 1],
    ]);
  });

  it("gives a new part the prompts below it", () => {
    const changed = insertItems(3, makePart("c"))(story);

    expect(promptsUnder(changed, "a").map(({ id }) => id)).toEqual(["p1"]);
    expect(promptsUnder(changed, "c").map(({ id }) => id)).toEqual(["p2"]);
  });

  it("joins a part's prompts to the one above when only its heading goes", () => {
    expect(promptsUnder(removeItem("b")(story), "a").map(({ id }) => id)).toEqual([
      "p1",
      "p2",
      "p3",
    ]);
  });

  it("takes a part out together with its prompts", () => {
    expect(order(removePartWithPrompts("a")(story))).toBe("p0 b p3");
  });

  it("moves a part with everything in it", () => {
    expect(order(movePart("b", "a", "before")(story))).toBe("p0 b p3 a p1 p2");
    expect(order(stepPart("a", 1)(story))).toBe("p0 b p3 a p1 p2");
    expect(stepPart("a", -1)(story)).toBe(story);
  });

  it("moves a prompt beside another and to the end of a part", () => {
    expect(order(moveBeside("p3", "p1", "before")(story))).toBe("p0 a p3 p1 p2 b");
    expect(order(moveToPart("p0", "a")(story))).toBe("a p1 p2 p0 b p3");
  });

  it("steps a prompt through a heading into the next part", () => {
    expect(order(stepPrompt("p2", 1)(story))).toBe("p0 a p1 b p2 p3");
    expect(stepPrompt("p0", -1)(story)).toBe(story);
  });

  it("copies a prompt right below itself", () => {
    expect(order(duplicatePrompt("p1", "copy")(story))).toBe("p0 a p1 copy p2 b p3");
  });

  it("starts a prompt with the workflow of the one above it", () => {
    const mixed = makeStory({
      workflows: ["w1", "w2"].map((id) => ({
        id,
        preset: id,
        inputs: {},
        per_prompt: [],
        mentions: "tag",
      })),
      items: [makePrompt("p1"), makePrompt("p2", { workflow_id: "w2" })],
    });

    expect(workflowAt(mixed, 1)).toBe("w1");
    expect(workflowAt(mixed, 2)).toBe("w2");
    expect(workflowAt(makeStory(), 0)).toBe("w1");
  });
});
