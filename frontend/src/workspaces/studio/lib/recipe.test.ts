import { describe, expect, it } from "vite-plus/test";
import type { GalleryItem } from "@/shared/types";
import {
  STUDIO_CASE_FILES,
  STUDIO_CASE_PRESETS,
  STUDIO_CASE_TAKE,
  STUDIO_RECIPE_CASES,
} from "@/test/studioRecipeCases";
import { changedSince, fileStem, recipeOf } from "./recipe";
import { presetSlots } from "./slots";
import { promptsOf } from "./story";

const files = new Map(
  Object.entries(STUDIO_CASE_FILES).map(([name, stamp]) => [
    name,
    { file: { name, ...stamp } } as Pick<GalleryItem, "file">,
  ]),
);

function read({ project, preset: name }: (typeof STUDIO_RECIPE_CASES)[number]) {
  const preset = STUDIO_CASE_PRESETS[name];
  const prompt = promptsOf(project).find(({ id }) => id === "shown")!;
  const groups = presetSlots(preset);
  const recipe = recipeOf({
    prompt,
    workflow: project.workflows[0],
    preset,
    groups,
    references: project.references,
    sharedText: project.shared_text,
    files,
  });
  return { prompt, groups, recipe };
}

describe("what a prompt runs with", () => {
  it.each(STUDIO_RECIPE_CASES)("is what the server renders after editing $edit", (entry) => {
    const { prompt, groups, recipe } = read(entry);

    expect(recipe).toEqual(entry.recipe);
    expect(changedSince(recipe, STUDIO_CASE_TAKE, groups).length > 0).toBe(entry.changed);
    expect(fileStem(entry.project, prompt)).toBe(entry.stem);
  });

  it.each([
    ["the text", ["Prompt"]],
    ["the added text", ["Added text"]],
    ["another file for a reference", ["Images"]],
    ["an own value", ["Length"]],
    ["another seed", ["Seed"]],
    ["another workflow", ["Workflow"]],
  ])("names what changed after editing %s", (edit, expected) => {
    const { groups, recipe } = read(STUDIO_RECIPE_CASES.find((entry) => entry.edit === edit)!);

    expect(changedSince(recipe, STUDIO_CASE_TAKE, groups)).toEqual(expected);
  });
});
