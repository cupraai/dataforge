/** Where each prompt stands between being written and being rendered. */
import type { GalleryItem, StudioRender, StudioTake, StudioTakesResponse } from "@/shared/types";
import type { OpenWorkflow } from "./openWorkflow";
import { changedSince, recipeOf } from "./recipe";
import { editPrompt, promptsOf, type Change, type Prompt, type Story } from "./story";

export type Standing =
  | "unwritten"
  | "new"
  | "changed"
  | "ready"
  | "failed"
  | "waiting"
  | "rendering";

export interface PromptState {
  standing: Standing;
  /** The take on show. */
  take: StudioTake | null;
  /** By number, the newest last. */
  takes: readonly StudioTake[];
  /** What a rendering would do differently from the take on show, by the names on screen. */
  changed: readonly string[];
  /** Why the last render made nothing. */
  failure: string | null;
  render: StudioRender | null;
  /** Its place in line, from 1, while it waits. */
  place: number;
}

export type PromptStates = ReadonlyMap<string, PromptState>;

/** The prompts the main button renders. */
export function isToRender({ standing }: PromptState): boolean {
  return standing === "new" || standing === "changed" || standing === "failed";
}

export function placeInLine(place: number): string {
  return place === 1 ? "Next in line" : `Number ${place} in line`;
}

/** How far ComfyUI is with a render, which is nothing until it samples. */
export function stepOf(render: StudioRender | null): { text: string; percent: number } {
  if (!render?.step || !render.steps) return { text: "Starting...", percent: 0 };
  const { step, steps } = render;
  return { text: `Step ${step} of ${steps}`, percent: (step / steps) * 100 };
}

/** What a part's heading says of its prompts. */
export interface PartTally {
  count: number;
  /** How many of them the main button would render. */
  toRender: number;
  /** How long its clips run together; 0 for stills and before the first is rendered. */
  seconds: number;
}

/** Without the takes ``listed``, what is missing is not known yet. */
export function tallyOf(
  prompts: readonly Prompt[],
  states: PromptStates,
  workflows: ReadonlyMap<string, OpenWorkflow>,
  listed: boolean,
): PartTally {
  let toRender = 0;
  let seconds = 0;
  for (const prompt of prompts) {
    const state = states.get(prompt.id);
    if (!state) continue;
    seconds += state.take?.item.file.duration ?? 0;
    if (listed && isToRender(state) && workflows.get(prompt.workflow_id)?.preset) toRender += 1;
  }
  return { count: prompts.length, toRender, seconds: Math.round(seconds) };
}

export type PromptFilter = "all" | "open" | "ready";

/** One in line still has to be rendered; one without a text is neither. */
export function passesFilter(filter: PromptFilter, state: PromptState): boolean {
  if (filter === "all") return true;
  const ready = state.standing === "ready";
  return filter === "ready" ? ready : !ready && state.standing !== "unwritten";
}

/** The take that stands for a prompt: the newest, or an older one picked since. */
export function shownTake(
  { chosen_take: choice }: Pick<Prompt, "chosen_take">,
  takes: readonly StudioTake[],
): StudioTake | null {
  const newest = takes.at(-1);
  if (!newest) return null;
  if (!choice || newest.number > choice.newest) return newest;
  return takes.find(({ id }) => id === choice.take_id) ?? newest;
}

export function chooseTake(
  promptId: string,
  take: StudioTake,
  takes: readonly StudioTake[],
): Change {
  const newest = takes.at(-1);
  const choice =
    !newest || newest.id === take.id ? null : { take_id: take.id, newest: newest.number };
  return editPrompt(promptId, (prompt) => ({ ...prompt, chosen_take: choice }));
}

const NO_TAKES: readonly StudioTake[] = [];

function byPrompt(takes: readonly StudioTake[]): Map<string, StudioTake[]> {
  const groups = new Map<string, StudioTake[]>();
  for (const take of takes) {
    const group = groups.get(take.prompt_id);
    if (group) group.push(take);
    else groups.set(take.prompt_id, [take]);
  }
  return groups;
}

interface StateSource {
  story: Story;
  workflows: ReadonlyMap<string, OpenWorkflow>;
  files: ReadonlyMap<string, GalleryItem> | null;
  /** Undefined until they are listed. */
  found: StudioTakesResponse | undefined;
}

function stateOf(
  prompt: Prompt,
  { story, workflows, files }: StateSource,
  takes: readonly StudioTake[],
  failure: string | null,
  render: StudioRender | null,
  place: number,
): PromptState {
  const take = shownTake(prompt, takes);
  const open = workflows.get(prompt.workflow_id);
  // Without its preset nothing says what the prompt would run with now.
  const changed =
    take && open?.preset
      ? changedSince(
          recipeOf({
            prompt,
            workflow: open.workflow,
            preset: open.preset,
            groups: open.groups,
            references: story.references,
            sharedText: story.shared_text,
            files,
          }),
          take,
          open.groups,
        )
      : [];
  const standing: Standing = render
    ? render.running
      ? "rendering"
      : "waiting"
    : !prompt.text.trim()
      ? "unwritten"
      : failure !== null
        ? "failed"
        : !take
          ? "new"
          : changed.length > 0
            ? "changed"
            : "ready";
  return { standing, take, takes, changed, failure, render, place };
}

/**
 * Reads every prompt's state. A prompt nothing changed for keeps the object it had, so its row
 * need not render again, and only what an edit touches is compared with its take.
 */
export function createStateReader(): (source: StateSource) => PromptStates {
  let known = new Map<string, { from: readonly unknown[]; state: PromptState }>();
  let grouped: { takes: readonly StudioTake[]; groups: Map<string, StudioTake[]> } | null = null;
  return (source) => {
    const { story, workflows, files, found } = source;
    if (grouped?.takes !== found?.takes) {
      grouped = found ? { takes: found.takes, groups: byPrompt(found.takes) } : null;
    }
    const failures = new Map(found?.failures.map((entry) => [entry.prompt_id, entry.message]));
    const renders = new Map(found?.renders.map((entry) => [entry.prompt_id, entry]));
    const line = found?.renders.filter(({ running }) => !running).map((entry) => entry.prompt_id);

    const next = new Map<string, { from: readonly unknown[]; state: PromptState }>();
    for (const prompt of promptsOf(story)) {
      const { id } = prompt;
      const takes = grouped?.groups.get(id) ?? NO_TAKES;
      const failure = failures.get(id) ?? null;
      const render = renders.get(id) ?? null;
      const place = (line?.indexOf(id) ?? -1) + 1;
      const from = [
        prompt,
        workflows.get(prompt.workflow_id),
        story.references,
        story.shared_text,
        files,
        takes,
        failure,
        render,
        place,
      ];
      const before = known.get(id);
      const same = before?.from.every((value, index) => value === from[index]);
      next.set(
        id,
        before && same
          ? before
          : { from, state: stateOf(prompt, source, takes, failure, render, place) },
      );
    }
    known = next;
    return new Map([...next].map(([id, { state }]) => [id, state]));
  };
}

/** Enough takes to steady the median without reaching back past a change of settings. */
const RECENT_TAKES = 5;

/** How long a take of this preset usually renders, in seconds; null before the first one. */
export function usualSeconds(takes: readonly StudioTake[], preset: string): number | null {
  const recent = takes
    .filter(({ recipe, seconds }) => recipe.preset === preset && seconds != null)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, RECENT_TAKES)
    .map(({ seconds }) => seconds ?? 0)
    .sort((a, b) => a - b);
  return recent[Math.floor(recent.length / 2)] ?? null;
}
