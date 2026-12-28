/** What can become of a take: its seed kept, its prompt brought back, or itself a reference. */
import { loadableKind } from "@/entities/asset/model/loadableKind";
import { notice } from "@/entities/project/editorNotice";
import { MAX_STUDIO_REFERENCES, STUDIO_SEED_INPUT } from "@/shared/constants";
import { newId } from "@/shared/lib/newId";
import type { StudioTake, StudioTakePrompt } from "@/shared/types";
import type { StudioContextValue } from "@/workspaces/studio/hooks/studioContext";
import { freeName, textRuns } from "./mentions";
import type { OpenWorkflow } from "./openWorkflow";
import { changedSince, recipeOf } from "./recipe";
import { setOwn, setPerPrompt } from "./settings";
import { editPrompt, type Prompt } from "./story";

/** What a reference calls a take's file: the project's folder of takes, and its name in there. */
export function takeFile({ item }: Pick<StudioTake, "item">): string {
  return item.file.path.split(/[\\/]/).slice(-2).join("/");
}

/** Whether the prompt renders with the seed of the take from now on. */
export function keepsSeed(prompt: Prompt, { workflow }: OpenWorkflow, take: StudioTake): boolean {
  return (
    take.seed != null &&
    workflow.per_prompt.includes(STUDIO_SEED_INPUT) &&
    prompt.inputs[STUDIO_SEED_INPUT] === take.seed
  );
}

export function toggleSeed(
  { editor }: StudioContextValue,
  prompt: Prompt,
  open: OpenWorkflow,
  take: StudioTake,
): void {
  if (keepsSeed(prompt, open, take)) {
    editor.edit(setOwn(prompt.id, STUDIO_SEED_INPUT, null));
    return;
  }
  const { id, per_prompt } = open.workflow;
  editor.edit((story) => {
    const ready = per_prompt.includes(STUDIO_SEED_INPUT)
      ? story
      : setPerPrompt(id, STUDIO_SEED_INPUT, true)(story);
    return setOwn(prompt.id, STUDIO_SEED_INPUT, take.seed ?? null)(ready);
  });
}

/** Room for the take's number behind the title of its prompt. */
const MAX_TITLE_IN_NAME = 48;

export function makeReference(
  { editor, say }: StudioContextValue,
  prompt: Prompt,
  take: StudioTake,
): void {
  const { references } = editor.read();
  const kind = loadableKind(take.item.file.media_type);
  if (!kind) return;
  if (references.length >= MAX_STUDIO_REFERENCES) {
    say(notice.refusal(`A project holds up to ${MAX_STUDIO_REFERENCES} references.`));
    return;
  }
  const title = prompt.title.trim().slice(0, MAX_TITLE_IN_NAME) || "Take";
  const name = freeName(
    `${title} ${take.number}`,
    references.map((entry) => entry.name),
  );
  const file = takeFile(take);
  const added = { id: newId(), name, kind, file, description: "", in_every_prompt: false };
  editor.edit((story) => ({ ...story, references: [...story.references, added] }), {
    done: `${name} joined the ${kind} references. Plug it in where the story goes on from here.`,
  });
}

/** The prompt as it was when the take was made, as far as a prompt decides that. */
function promptBefore(
  { recipe, seed }: StudioTake,
  written: StudioTakePrompt,
  prompt: Prompt,
  { workflow, preset }: OpenWorkflow,
  references: StudioContextValue["references"],
): Prompt {
  const known = new Map(references.map((entry) => [entry.id, entry.name]));
  const named = Object.entries(written.names).map(([id, name]) => ({ id, name }));
  const inputs = { ...prompt.inputs };
  for (const name of workflow.per_prompt) {
    const isSeed = name === STUDIO_SEED_INPUT;
    // The seed of the take, kept since, is no change of its prompt.
    if (isSeed && seed != null && inputs[name] === seed) continue;
    const then = isSeed ? (recipe.seed ?? null) : recipe.inputs[name];
    if (then === undefined) continue;
    const saved = preset?.inputs.find((entry) => entry.name === name)?.default;
    if (then === null || then === (workflow.inputs[name] ?? saved)) delete inputs[name];
    else inputs[name] = then;
  }
  return {
    ...prompt,
    workflow_id: workflow.id,
    text: textRuns(written.text, named)
      .map((run) => {
        const name = run.reference && known.get(run.reference.id);
        return name ? `@${name}` : run.text;
      })
      .join(""),
    references: Object.fromEntries(
      Object.entries(written.references).filter(([, id]) => known.has(id)),
    ),
    inputs,
  };
}

/** Brings back what the prompt itself was, and says what is still different then. */
export function goBackTo(
  { editor, files, workflows }: StudioContextValue,
  prompt: Prompt,
  take: StudioTake,
): void {
  if (!take.prompt) return;
  const { references, shared_text } = editor.read();
  const uses = (open: OpenWorkflow | undefined) => open?.workflow.preset === take.recipe.preset;
  const now = workflows.get(prompt.workflow_id);
  const open = uses(now) ? now : ([...workflows.values()].find(uses) ?? now);
  if (!open) return;
  const before = promptBefore(take, take.prompt, prompt, open, references);
  const { workflow, preset, groups } = open;
  const still = preset
    ? changedSince(
        recipeOf({
          prompt: before,
          workflow,
          preset,
          groups,
          references,
          sharedText: shared_text,
          files,
        }),
        take,
        groups,
      )
    : [];
  const rest = still.length > 0 ? ` Still different: ${still.join(", ")}.` : "";
  editor.edit(
    editPrompt(prompt.id, () => before),
    { done: `The prompt is as it was for take ${take.number}.${rest}` },
  );
}
