/**
 * What a prompt runs with, and how that differs from what a take was made with.
 * `modules/studio/recipe.py` renders by the same rules; `recipe.test.ts` holds the two together.
 */
import { LOADABLE_KINDS } from "@/entities/asset/model/loadableKind";
import { STUDIO_FILE_NAME_FIELDS, STUDIO_SEED_INPUT } from "@/shared/constants";
import type {
  ComfyInputValue,
  ComfyPresetSummary,
  GalleryItem,
  StudioRecipe,
  StudioReference,
  StudioTake,
  StudioTakeReference,
  StudioWorkflow,
} from "@/shared/types";
import { textRuns } from "./mentions";
import { filledSlots, isNumbered, type SlotGroup } from "./slots";
import { partsOf, promptsUnder, promptNumbers, type Prompt, type Story } from "./story";

/** What a recipe is read from; the same objects give the same recipe. */
export interface RecipeSource {
  prompt: Prompt;
  workflow: StudioWorkflow;
  preset: ComfyPresetSummary;
  groups: readonly SlotGroup[];
  references: readonly StudioReference[];
  sharedText: string;
  /** The folder's files by name; null while they are being listed. */
  files: ReadonlyMap<string, Pick<GalleryItem, "file">> | null;
}

/** The references by the loader they are plugged into, those of every prompt too. */
function pluggedIn({ prompt, groups, references }: RecipeSource): Map<string, StudioReference> {
  const rows = filledSlots(prompt, groups, references);
  return new Map(
    rows.flatMap((row, group) =>
      row.flatMap((slot, index): [string, StudioReference][] =>
        slot ? [[groups[group].slots[index].key, slot.reference]] : [],
      ),
    ),
  );
}

function described(reference: StudioReference, first: boolean): string {
  return (first && reference.description.trim()) || reference.name;
}

function spokenText(source: RecipeSource, plugged: ReadonlyMap<string, StudioReference>): string {
  const tagged = new Set(source.preset.references.flatMap(({ name, tag }) => (tag ? name : [])));
  const asTag = new Set(
    source.workflow.mentions === "tag"
      ? [...plugged].flatMap(([loader, { id }]) => (tagged.has(loader) ? id : []))
      : [],
  );
  const seen = new Set<string>();
  return textRuns(source.prompt.text, source.references)
    .map(({ text, reference }) => {
      if (!reference) return text;
      const first = !seen.has(reference.id);
      seen.add(reference.id);
      return asTag.has(reference.id) ? `@${reference.id}` : described(reference, first);
    })
    .join("")
    .trim();
}

export function recipeOf(source: RecipeSource): StudioRecipe {
  const { prompt, workflow, preset, sharedText, files } = source;
  const plugged = pluggedIn(source);
  const own = Object.entries(prompt.inputs).filter(([name]) => workflow.per_prompt.includes(name));
  const entered: Record<string, ComfyInputValue> = {
    ...workflow.inputs,
    ...Object.fromEntries(own),
  };
  const seed = entered[STUDIO_SEED_INPUT];
  return {
    preset: workflow.preset,
    text: spokenText(source, plugged),
    shared_text: sharedText.trim(),
    references: Object.fromEntries(
      [...plugged].map(([loader, { id, name, file }]): [string, StudioTakeReference] => {
        const found = files?.get(file)?.file;
        const stamp = { size: found?.size ?? null, modified_at: found?.modified_at ?? null };
        return [loader, { id, name, file, ...stamp }];
      }),
    ),
    inputs: Object.fromEntries(
      preset.inputs.map(({ name, default: saved }) => [name, entered[name] ?? saved]),
    ),
    seed: typeof seed === "number" && Number.isInteger(seed) ? seed : null,
  };
}

function isSameFile(
  now: StudioTakeReference | undefined,
  then: StudioTakeReference | undefined,
): boolean {
  if (!now || !then || now.file !== then.file) return now === then;
  if (now.size === null || then.size === null) return true;
  return now.size === then.size && now.modified_at === then.modified_at;
}

/** What a rendering would do differently from a take, by the names on screen; empty for nothing. */
export function changedSince(
  now: StudioRecipe,
  take: Pick<StudioTake, "seed" | "recipe">,
  groups: readonly SlotGroup[],
): string[] {
  const then = take.recipe;
  if (now.preset !== then.preset) return ["Workflow"];
  const changed: string[] = [];
  if (now.text !== then.text) changed.push("Prompt");
  if (now.shared_text !== then.shared_text) changed.push("Added text");

  const labels = new Map(
    groups.flatMap((group) =>
      group.slots.map(({ key }): [string, string] => [key, groupLabel(group)]),
    ),
  );
  const loaders = [
    ...labels.keys(),
    ...Object.keys(now.references),
    ...Object.keys(then.references),
  ];
  const plugs = loaders
    .filter((loader) => !isSameFile(now.references[loader], then.references[loader]))
    .map((loader) => labels.get(loader) ?? loader);
  changed.push(...new Set(plugs));

  for (const [name, value] of Object.entries(now.inputs)) {
    if (value !== (then.inputs[name] ?? value)) changed.push(name);
  }
  // Several takes of one render count up from the entered seed.
  if (now.seed !== null && now.seed !== take.seed && now.seed !== then.seed) {
    changed.push(STUDIO_SEED_INPUT);
  }
  return changed;
}

function groupLabel(group: SlotGroup): string {
  if (!isNumbered(group)) return group.name;
  const { many } = LOADABLE_KINDS[group.kind];
  return many[0].toUpperCase() + many.slice(1);
}

const MAX_STEM_LENGTH = 100;

function namePart(text: string): string {
  return text
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "_")
    .replace(/^_+|_+$/g, "");
}

/** What a prompt's files are called, before the take's number. */
export function fileStem(story: Story, prompt: Prompt): string {
  const numbers = promptNumbers(story);
  const number = String(numbers.get(prompt.id) ?? 1).padStart(
    Math.max(2, String(numbers.size).length),
    "0",
  );
  const part = partsOf(story).find(({ id }) => promptsUnder(story, id).includes(prompt));
  const texts = [number, namePart(prompt.title), namePart(part?.name ?? ""), namePart(story.name)];
  const values = new Map(STUDIO_FILE_NAME_FIELDS.map((field, index) => [`${field}`, texts[index]]));
  const name = story.output.file_name
    .replace(/\{(\w+)\}/g, (_match, field: string) => values.get(field.toLowerCase()) ?? "")
    // An empty field leaves its separators behind.
    .replace(/([_\- ])\1+/g, "$1")
    .replace(/^[_\- .]+|[_\- .]+$/g, "")
    .slice(0, MAX_STEM_LENGTH)
    .replace(/[_\- .]+$/, "");
  return name.replace(/[^\p{L}\p{N}_\- ]/gu, "-").replace(/^[ .]+|[ .]+$/g, "") || number;
}
