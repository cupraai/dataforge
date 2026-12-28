/** Which workflow renders what, and what becomes of a prompt that another one takes over. */
import { newId } from "@/shared/lib/newId";
import type { ComfyPresetSummary, StudioReference, StudioWorkflow } from "@/shared/types";
import type { OpenWorkflow } from "./openWorkflow";
import { presetSettings, usuallyPerPrompt } from "./settings";
import { plugAnywhere } from "./slots";
import { isPrompt, promptsOf, type Change, type Prompt, type Story } from "./story";

/** How many prompts each workflow renders, by its id. */
export function promptsPerWorkflow(story: Story): Map<string, number> {
  const counts = new Map(story.workflows.map(({ id }): [string, number] => [id, 0]));
  for (const { workflow_id: id } of promptsOf(story)) counts.set(id, (counts.get(id) ?? 0) + 1);
  return counts;
}

export function newWorkflow(preset: ComfyPresetSummary): StudioWorkflow {
  return {
    id: newId(),
    preset: preset.name,
    inputs: {},
    per_prompt: usuallyPerPrompt(presetSettings(preset)),
    mentions: "tag",
  };
}

export const addWorkflow =
  (workflow: StudioWorkflow): Change =>
  (story) => ({ ...story, workflows: [...story.workflows, workflow] });

/** Only for one that renders no prompt. */
export const removeWorkflow =
  (id: string): Change =>
  (story) => ({ ...story, workflows: story.workflows.filter((entry) => entry.id !== id) });

const byLoader = new Intl.Collator("en", { numeric: true });

/**
 * The prompt as another workflow renders it. References keep a slot of the same name and kind,
 * the others go where there is room, and what finds none is left out.
 */
export function intoWorkflow(
  prompt: Prompt,
  { workflow, preset, groups }: OpenWorkflow,
  references: readonly StudioReference[],
): Prompt {
  // Nothing says what a workflow takes whose preset is gone.
  if (!preset) return { ...prompt, workflow_id: workflow.id };
  const byId = new Map(references.map((entry) => [entry.id, entry]));
  const kinds = new Map(
    groups.flatMap(({ kind, slots }) => slots.map(({ key }): [string, string] => [key, kind])),
  );
  const plugs = Object.entries(prompt.references).sort(([a], [b]) => byLoader.compare(a, b));
  const fits = ([loader, id]: [string, string]) =>
    kinds.has(loader) && kinds.get(loader) === byId.get(id)?.kind;
  const start: Prompt = {
    ...prompt,
    workflow_id: workflow.id,
    references: Object.fromEntries(plugs.filter(fits)),
  };
  return plugs
    .filter((plug) => !fits(plug))
    .reduce((next, [, id]) => {
      const reference = byId.get(id);
      return reference ? plugAnywhere(next, groups, reference) : next;
    }, start);
}

/** The references that ``prompts`` lose on the way into another workflow, each once. */
export function lostOnTheWay(
  prompts: readonly Prompt[],
  open: OpenWorkflow,
  references: readonly StudioReference[],
): StudioReference[] {
  const lost = new Set(
    prompts.flatMap((prompt) => {
      const kept = new Set(Object.values(intoWorkflow(prompt, open, references).references));
      return Object.values(prompt.references).filter((id) => !kept.has(id));
    }),
  );
  return references.filter(({ id, in_every_prompt }) => lost.has(id) && !in_every_prompt);
}

export const moveIntoWorkflow =
  (promptIds: ReadonlySet<string>, open: OpenWorkflow): Change =>
  (story) => ({
    ...story,
    items: story.items.map((item) =>
      isPrompt(item) && promptIds.has(item.id) ? intoWorkflow(item, open, story.references) : item,
    ),
  });
