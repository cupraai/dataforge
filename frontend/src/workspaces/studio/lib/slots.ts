/** The numbered slots a workflow takes references in, and what stands in each of them. */
import { LOADABLE_KINDS } from "@/entities/asset/model/loadableKind";
import { STUDIO_SOURCE_SLOT } from "@/shared/constants";
import type {
  ComfyMediaKind,
  ComfyPresetReference,
  ComfyPresetSummary,
  StudioReference,
} from "@/shared/types";
import { editPrompt, promptsOf, type Change, type Prompt, type Story } from "./story";

export interface Slot {
  /** The preset's name of its loader, which a prompt files the reference under. */
  key: string;
  label: string;
  /** Unset for a slot with a role of its own, such as a first frame. */
  number: number | null;
}

/** The slots of one name: "Image 1" to "Image 9", or a single one with a role of its own. */
export interface SlotGroup {
  name: string;
  kind: ComfyMediaKind;
  slots: readonly Slot[];
}

export interface FilledSlot {
  reference: StudioReference;
  /** False for a reference that joins every prompt and has no slot of this prompt's choosing. */
  own: boolean;
}

/** What stands in a group's slots, up to the last one filled; null is a slot left empty. */
export type SlotRow = readonly (FilledSlot | null)[];

const NUMBERED = /^(.*?\D)\s*(\d+)$/;

export function isNumbered(group: SlotGroup): boolean {
  return group.slots[0].number !== null;
}

export function groupLoaders(loaders: readonly ComfyPresetReference[]): SlotGroup[] {
  const groups = new Map<string, SlotGroup & { slots: Slot[] }>();
  for (const { name, kind } of loaders) {
    const [, stem, digits] = NUMBERED.exec(name) ?? [];
    const key = `${kind} ${(stem ?? name).toLowerCase()} ${digits === undefined ? "role" : ""}`;
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { name: stem ?? name, kind, slots: [] }));
    group.slots.push({
      key: name,
      label: name,
      number: digits === undefined ? null : Number(digits),
    });
  }
  return [...groups.values()];
}

/** The slots of a preset: its start file first, then the loaders it names. */
export function presetSlots(
  preset: Pick<ComfyPresetSummary, "references" | "source_kind">,
): SlotGroup[] {
  const named = groupLoaders(preset.references);
  if (!preset.source_kind) return named;
  const label = `Start ${preset.source_kind}`;
  const slot = { key: STUDIO_SOURCE_SLOT, label, number: null };
  return [{ name: label, kind: preset.source_kind, slots: [slot] }, ...named];
}

/** The slots that are in use, for a workflow whose preset is gone or not read yet. */
export function usedSlots(story: Story, workflowId: string): SlotGroup[] {
  const kinds = new Map(story.references.map((reference) => [reference.id, reference.kind]));
  const loaders = new Map<string, ComfyPresetReference>();
  for (const prompt of promptsOf(story)) {
    if (prompt.workflow_id !== workflowId) continue;
    for (const [name, id] of Object.entries(prompt.references)) {
      loaders.set(name, { name, kind: kinds.get(id) ?? "image" });
    }
  }
  const byName = new Intl.Collator("en", { numeric: true });
  return groupLoaders([...loaders.values()].sort((a, b) => byName.compare(a.name, b.name)));
}

/** Where a reference goes that names no slot: behind the last one, else into the first gap. */
function nextSlot(row: readonly unknown[], group: SlotGroup): number {
  return row.length < group.slots.length ? row.length : row.findIndex((entry) => entry === null);
}

/** The prompt's own references by slot, up to the last one. */
function ownIds(prompt: Prompt, group: SlotGroup): (string | null)[] {
  const ids = group.slots.map(({ key }) => prompt.references[key] ?? null);
  while (ids.at(-1) === null) ids.pop();
  return ids;
}

/** What a prompt runs with: its own references, then the ones that join every prompt. */
export function filledSlots(
  prompt: Prompt,
  groups: readonly SlotGroup[],
  references: readonly StudioReference[],
): SlotRow[] {
  const byId = new Map(references.map((reference) => [reference.id, reference]));
  const rows = groups.map((group): (FilledSlot | null)[] =>
    ownIds(prompt, group).map((id) => {
      const reference = id === null ? undefined : byId.get(id);
      return reference ? { reference, own: true } : null;
    }),
  );
  const plugged = new Set(Object.values(prompt.references));
  for (const reference of references) {
    if (!reference.in_every_prompt || plugged.has(reference.id)) continue;
    for (const [index, group] of groups.entries()) {
      if (group.kind !== reference.kind || !isNumbered(group)) continue;
      const at = nextSlot(rows[index], group);
      if (at < 0) continue;
      rows[index][at] = { reference, own: false };
      break;
    }
  }
  return rows;
}

/** The numbers of the prompts that run with each reference, by its id. */
export function referenceUses(
  story: Story,
  groupsOf: (workflowId: string) => readonly SlotGroup[],
): Map<string, number[]> {
  const uses = new Map(story.references.map(({ id }): [string, number[]] => [id, []]));
  for (const [index, prompt] of promptsOf(story).entries()) {
    const rows = filledSlots(prompt, groupsOf(prompt.workflow_id), story.references);
    const plugged = new Set(rows.flatMap((row) => row.flatMap((slot) => slot?.reference.id ?? [])));
    for (const id of plugged) uses.get(id)?.push(index + 1);
  }
  return uses;
}

function withRow(prompt: Prompt, group: SlotGroup, ids: readonly (string | null)[]): Prompt {
  const references = { ...prompt.references };
  for (const [index, { key }] of group.slots.entries()) {
    const id = ids[index] ?? null;
    if (id === null) delete references[key];
    else references[key] = id;
  }
  return { ...prompt, references };
}

/** One that stands elsewhere in the group trades places with what is in the slot. */
export function plugIn(
  prompt: Prompt,
  group: SlotGroup,
  index: number,
  referenceId: string,
): Prompt {
  const ids: (string | null)[] = group.slots.map(({ key }) => prompt.references[key] ?? null);
  const from = ids.indexOf(referenceId);
  if (from >= 0) ids[from] = ids[index];
  ids[index] = referenceId;
  return withRow(prompt, group, ids);
}

/** The slot stays, empty, so nothing behind it gets another number. */
export function emptySlot(prompt: Prompt, group: SlotGroup, index: number): Prompt {
  const ids = ownIds(prompt, group);
  ids[index] = null;
  return withRow(prompt, group, ids);
}

/** Moves everything behind an empty slot up by one. */
export function closeGap(prompt: Prompt, group: SlotGroup, index: number): Prompt {
  return withRow(
    prompt,
    group,
    ownIds(prompt, group).filter((_id, at) => at !== index),
  );
}

/** Puts a reference where there is room; the same prompt when it is in already or cannot go in. */
export function plugAnywhere(
  prompt: Prompt,
  groups: readonly SlotGroup[],
  reference: StudioReference,
): Prompt {
  if (reference.in_every_prompt) return prompt;
  if (groups.some((group) => ownIds(prompt, group).includes(reference.id))) return prompt;
  for (const group of groups) {
    if (group.kind !== reference.kind) continue;
    const at = nextSlot(ownIds(prompt, group), group);
    if (at >= 0) return plugIn(prompt, group, at, reference.id);
  }
  return prompt;
}

/** Why ``plugAnywhere`` left the prompt as it is. */
export function whyNotPlugged(
  prompt: Prompt,
  groups: readonly SlotGroup[],
  reference: StudioReference,
  presetName: string,
): string {
  if (reference.in_every_prompt) return `${reference.name} is in every prompt.`;
  if (Object.values(prompt.references).includes(reference.id)) {
    return `${reference.name} is plugged in already.`;
  }
  const { many } = LOADABLE_KINDS[reference.kind];
  const room = groups
    .filter((group) => group.kind === reference.kind)
    .reduce((sum, group) => sum + group.slots.length, 0);
  return room === 0
    ? `${presetName} takes no ${many}.`
    : `${presetName} takes ${room === 1 ? "only one" : `${room} ${many} at most`}.`;
}

export const removeReference =
  (id: string): Change =>
  (story) => {
    const without: Story = {
      ...story,
      references: story.references.filter((reference) => reference.id !== id),
    };
    return promptsOf(story)
      .filter((prompt) => Object.values(prompt.references).includes(id))
      .reduce(
        (next, { id: promptId }) =>
          editPrompt(promptId, (prompt) => ({
            ...prompt,
            references: Object.fromEntries(
              Object.entries(prompt.references).filter(([, value]) => value !== id),
            ),
          }))(next),
        without,
      );
  };
