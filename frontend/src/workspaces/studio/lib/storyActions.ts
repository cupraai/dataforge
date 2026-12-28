/** What the project's buttons, menus and keys do: change the story, then show where it changed. */
import { notice } from "@/entities/project/editorNotice";
import { MAX_STUDIO_ITEMS } from "@/shared/constants";
import { newId } from "@/shared/lib/newId";
import type { StudioContextValue } from "@/workspaces/studio/hooks/studioContext";
import type { OpenWorkflow } from "./openWorkflow";
import { plugAnywhere, whyNotPlugged } from "./slots";
import { passesFilter } from "./standing";
import type { StudioTab } from "./studioView";
import {
  countOf,
  duplicatePrompt,
  editPrompt,
  insertItems,
  isPrompt,
  moveToPart,
  newPart,
  newPrompt,
  partLabel,
  partsOf,
  promptLabel,
  promptsOf,
  promptsUnder,
  removeItem,
  removePartWithPrompts,
  workflowAt,
  type Part,
  type Prompt,
} from "./story";

export type Studio = Pick<StudioContextValue, "editor" | "renders" | "view" | "say">;

/** Something added has to be seen, so it also ends a filter. */
function makeRoom({ editor, say, view }: Studio, count: number): boolean {
  if (editor.read().items.length + count <= MAX_STUDIO_ITEMS) {
    view.setState({ filter: "all" });
    return true;
  }
  say(notice.refusal(`A project holds up to ${MAX_STUDIO_ITEMS} prompts and parts.`));
  return false;
}

/** Brings a prompt or part on screen, out of a folded part if need be. */
export function reveal({ editor, view }: Studio, id: string, type = false): void {
  const story = editor.read();
  const isHere = promptsOf(story).some((prompt) => prompt.id === id);
  view.setState(({ current, folded }) => ({
    current: isHere ? id : current,
    folded: folded.filter((part) => promptsUnder(story, part).every((prompt) => prompt.id !== id)),
    wanted: { id, type },
  }));
}

/** The current prompt goes along, or the first one where none is. */
export function showTab(studio: Studio, tab: StudioTab): void {
  const { current } = studio.view.getState();
  const prompts = promptsOf(studio.editor.read());
  const known = prompts.find(({ id }) => id === current) ?? (tab === "focus" && prompts[0]);
  studio.view.setState({ tab });
  if (known) reveal(studio, known.id);
}

export function openInFocus(studio: Studio, promptId: string): void {
  studio.view.setState({ current: promptId });
  showTab(studio, "focus");
}

/** Without a place, at the end. It is written in the list. */
export function addPrompt(studio: Studio, at = studio.editor.read().items.length): void {
  if (!makeRoom(studio, 1)) return;
  studio.view.setState({ tab: "prompts" });
  const prompt = newPrompt(workflowAt(studio.editor.read(), at));
  studio.editor.edit(insertItems(at, prompt));
  reveal(studio, prompt.id, true);
}

export function addPrompts(studio: Studio, prompts: readonly Prompt[]): boolean {
  if (!makeRoom(studio, prompts.length)) return false;
  const at = studio.editor.read().items.length;
  studio.editor.edit(insertItems(at, ...prompts), {
    done: `${countOf(prompts.length, "prompt")} added at the end.`,
  });
  reveal(studio, prompts[0].id);
  return true;
}

/** The prompts below the new heading, up to the next one, become its own. */
export function addPart(studio: Studio, at = studio.editor.read().items.length): void {
  if (!makeRoom(studio, 1)) return;
  const part = newPart();
  const below = studio.editor.read().items.slice(at);
  const end = below.findIndex((item) => !isPrompt(item));
  const count = end < 0 ? below.length : end;
  studio.editor.edit(insertItems(at, part), {
    done: count
      ? `${countOf(count, "prompt")} below it ${count === 1 ? "belongs" : "belong"} to the new part.`
      : undefined,
  });
  studio.view.setState({ naming: part.id, wanted: { id: part.id, type: false } });
}

/** Where a prompt goes to become the last one of a part. */
export function endOfPart(studio: Studio, partId: string): number {
  const story = studio.editor.read();
  const heading = story.items.findIndex((item) => item.id === partId);
  return heading + 1 + promptsUnder(story, partId).length;
}

export function copyPrompt(studio: Studio, id: string): void {
  if (!makeRoom(studio, 1)) return;
  const copyId = newId();
  studio.editor.edit(duplicatePrompt(id, copyId));
  reveal(studio, copyId, true);
}

export function deletePrompt(
  { editor }: Studio,
  prompt: Prompt,
  number: number,
  wasRendered: boolean,
): void {
  const deleted = `${prompt.title || `Prompt ${number}`} deleted.`;
  editor.edit(removeItem(prompt.id), {
    done: wasRendered ? `${deleted} Its rendered files stay in the folder.` : deleted,
  });
}

export function sendToPart({ editor }: Studio, prompt: Prompt, part: Part): void {
  editor.edit(moveToPart(prompt.id, part.id), {
    done: `${promptLabel(prompt)} moved to the end of ${partLabel(part)}.`,
  });
}

/** The part above another one, which its prompts join when the heading goes. */
export function partAbove(studio: Studio, partId: string): Part | null {
  const parts = partsOf(studio.editor.read());
  return parts[parts.findIndex((part) => part.id === partId) - 1] ?? null;
}

export function joinWithAbove(studio: Studio, part: Part): void {
  const count = promptsUnder(studio.editor.read(), part.id).length;
  const above = partAbove(studio, part.id);
  const joined = `${countOf(count, "prompt")} of ${partLabel(part)}`;
  studio.editor.edit(removeItem(part.id), {
    done: above
      ? `${joined} joined ${partLabel(above)}.`
      : `${joined} ${count === 1 ? "is" : "are"} without a part now.`,
  });
}

export function deletePart(studio: Studio, part: Part): void {
  const count = promptsUnder(studio.editor.read(), part.id).length;
  studio.editor.edit(removePartWithPrompts(part.id), {
    done: count
      ? `${partLabel(part)} and its ${countOf(count, "prompt")} deleted.`
      : `${partLabel(part)} deleted.`,
  });
}

/** Goes to the prompt before or after the current one, with the caret if it is to ``type``. */
export function stepCurrent(studio: Studio, by: -1 | 1, type: boolean): void {
  const { current, filter, tab } = studio.view.getState();
  const states = studio.renders.states();
  // Only the list leaves out what the filter does.
  const prompts = promptsOf(studio.editor.read()).filter(({ id }) => {
    const state = states.get(id);
    return (
      tab !== "prompts" || id === current || (state !== undefined && passesFilter(filter, state))
    );
  });
  const at = prompts.findIndex(({ id }) => id === current);
  const next = prompts[at < 0 ? 0 : at + by];
  if (next) reveal(studio, next.id, type);
}

/** Puts a dragged reference into a prompt where there is room, or says why it cannot go in. */
export function plugReference(
  { editor, say }: Studio,
  prompt: Prompt,
  { groups, workflow }: OpenWorkflow,
  referenceId: string,
): void {
  const reference = editor.read().references.find(({ id }) => id === referenceId);
  if (!reference) return;
  const next = plugAnywhere(prompt, groups, reference);
  if (next === prompt) {
    say(notice.refusal(whyNotPlugged(prompt, groups, reference, workflow.preset)));
  } else editor.edit(editPrompt(prompt.id, () => next));
}
