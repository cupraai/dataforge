/** The order of a story: prompts, and the headings that sort them into parts. */
import { newId } from "@/shared/lib/newId";
import type { StudioPart, StudioProject, StudioPrompt } from "@/shared/types";

export type Story = StudioProject;
export type Prompt = StudioPrompt;
export type Part = StudioPart;
export type Item = Story["items"][number];
export type Change = (story: Story) => Story;

/** A heading with the prompts up to the next one; those above the first heading have none. */
export interface Section {
  part: Part | null;
  prompts: Prompt[];
}

export function isPrompt(item: Item): item is Prompt {
  return item.type === "prompt";
}

export function promptsOf(story: Story): Prompt[] {
  return story.items.filter(isPrompt);
}

/** Each prompt's place in the story by its id, counted from 1. */
export function promptNumbers(story: Story): Map<string, number> {
  return new Map(promptsOf(story).map(({ id }, index) => [id, index + 1]));
}

export function partsOf(story: Story): Part[] {
  return story.items.filter((item) => item.type === "part");
}

export function sectionsOf(story: Story): Section[] {
  const sections: Section[] = [{ part: null, prompts: [] }];
  for (const item of story.items) {
    if (item.type === "part") sections.push({ part: item, prompts: [] });
    else sections[sections.length - 1].prompts.push(item);
  }
  return sections;
}

function fromSections(story: Story, sections: readonly Section[]): Story {
  const items = sections.flatMap(({ part, prompts }) => (part ? [part, ...prompts] : prompts));
  return { ...story, items };
}

export function promptsUnder(story: Story, partId: string): Prompt[] {
  return sectionsOf(story).find(({ part }) => part?.id === partId)?.prompts ?? [];
}

export function newPrompt(workflowId: string, text = "", title = ""): Prompt {
  return {
    type: "prompt",
    id: newId(),
    workflow_id: workflowId,
    title,
    text,
    references: {},
    inputs: {},
  };
}

export function newPart(name = ""): Part {
  return { type: "part", id: newId(), name };
}

/** The workflow a prompt put at this place starts with: its neighbour's, the one above first. */
export function workflowAt(story: Story, at: number): string {
  const above = story.items.slice(0, at).filter(isPrompt).at(-1);
  return (above ?? promptsOf(story).at(0))?.workflow_id ?? story.workflows[0].id;
}

export const insertItems =
  (at: number, ...added: Item[]): Change =>
  (story) => ({
    ...story,
    items: [...story.items.slice(0, at), ...added, ...story.items.slice(at)],
  });

export const removeItem =
  (id: string): Change =>
  (story) => ({ ...story, items: story.items.filter((item) => item.id !== id) });

/** Takes a heading out along with the prompts below it. */
export const removePartWithPrompts =
  (partId: string): Change =>
  (story) =>
    fromSections(
      story,
      sectionsOf(story).filter(({ part }) => part?.id !== partId),
    );

export const editPrompt =
  (id: string, change: (prompt: Prompt) => Prompt): Change =>
  (story) => ({
    ...story,
    items: story.items.map((item) => (isPrompt(item) && item.id === id ? change(item) : item)),
  });

export const renamePart =
  (id: string, name: string): Change =>
  (story) => ({
    ...story,
    items: story.items.map((item) =>
      item.type === "part" && item.id === id ? { ...item, name } : item,
    ),
  });

export const duplicatePrompt =
  (id: string, copyId: string): Change =>
  (story) => {
    const at = story.items.findIndex((item) => item.id === id);
    const original = story.items[at];
    if (!original || !isPrompt(original)) return story;
    return insertItems(at + 1, { ...original, id: copyId, chosen_take: null })(story);
  };

/** Puts a prompt before or after another item. */
export const moveBeside =
  (id: string, besideId: string, side: "before" | "after"): Change =>
  (story) => {
    const moved = story.items.find((item) => item.id === id);
    if (!moved || id === besideId) return story;
    const rest = story.items.filter((item) => item !== moved);
    const beside = rest.findIndex((item) => item.id === besideId);
    if (beside < 0) return story;
    rest.splice(beside + (side === "after" ? 1 : 0), 0, moved);
    return { ...story, items: rest };
  };

/** One prompt up or down, through the headings between them. */
export const stepPrompt =
  (id: string, by: -1 | 1): Change =>
  (story) => {
    const at = story.items.findIndex((item) => item.id === id);
    const beside = story.items[at + by];
    if (at < 0 || !beside) return story;
    return moveBeside(id, beside.id, by < 0 ? "before" : "after")(story);
  };

export const moveToPart =
  (id: string, partId: string): Change =>
  (story) => {
    const moved = story.items.find((item) => item.id === id);
    if (!moved || !isPrompt(moved)) return story;
    const sections = sectionsOf(removeItem(id)(story));
    const target = sections.find(({ part }) => part?.id === partId);
    if (!target) return story;
    target.prompts.push(moved);
    return fromSections(story, sections);
  };

/** Puts a part, with everything in it, before or after another one. */
export const movePart =
  (id: string, besideId: string, side: "before" | "after"): Change =>
  (story) => {
    const sections = sectionsOf(story);
    const moved = sections.find(({ part }) => part?.id === id);
    if (!moved || id === besideId) return story;
    const rest = sections.filter((section) => section !== moved);
    const beside = rest.findIndex(({ part }) => part?.id === besideId);
    if (beside < 0) return story;
    rest.splice(beside + (side === "after" ? 1 : 0), 0, moved);
    return fromSections(story, rest);
  };

export const stepPart =
  (id: string, by: -1 | 1): Change =>
  (story) => {
    const parts = partsOf(story);
    const beside = parts[parts.findIndex((part) => part.id === id) + by];
    return beside ? movePart(id, beside.id, by < 0 ? "before" : "after")(story) : story;
  };

export function partLabel(part: Part): string {
  return part.name || "Untitled part";
}

export function promptLabel(prompt: Prompt): string {
  return prompt.title || "Untitled";
}

export function countOf(count: number, one: string): string {
  return `${count} ${one}${count === 1 ? "" : "s"}`;
}
