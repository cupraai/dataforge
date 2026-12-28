/** What a workflow's prompts run with: the values they share, and the ones a prompt has itself. */
import { STUDIO_PER_PROMPT_INPUTS, STUDIO_SEED_INPUT } from "@/shared/constants";
import type {
  ComfyInputValue,
  ComfyPresetInput,
  ComfyPresetSummary,
  StudioMentions,
  StudioWorkflow,
} from "@/shared/types";
import { editPrompt, type Change } from "./story";

export interface Setting {
  name: string;
  kind: ComfyPresetInput["kind"];
  /** Runs while nothing is entered; the seed is a new one each time then. */
  fallback: string;
}

/** The preset's inputs, and the seed when it takes one. */
export function presetSettings(
  preset: Pick<ComfyPresetSummary, "inputs" | "accepts_generation_seed">,
): Setting[] {
  const settings = preset.inputs.map(({ name, kind, default: saved }): Setting => ({
    name,
    kind,
    fallback: kind === "boolean" ? (saved ? "On" : "Off") : String(saved),
  }));
  if (preset.accepts_generation_seed === false) return settings;
  return [...settings, { name: STUDIO_SEED_INPUT, kind: "integer", fallback: "Random" }];
}

/** The settings that start out with a field on every prompt. */
export function usuallyPerPrompt(settings: readonly Setting[]): string[] {
  const usual: readonly string[] = STUDIO_PER_PROMPT_INPUTS;
  return settings.map(({ name }) => name).filter((name) => usual.includes(name.toLowerCase()));
}

export function shownValue(value: ComfyInputValue | undefined): string {
  if (value === undefined) return "";
  return typeof value === "boolean" ? (value ? "On" : "Off") : String(value);
}

/** What a prompt's empty field stands for. */
export function sharedFallback(setting: Setting, workflow: StudioWorkflow): string {
  return shownValue(workflow.inputs[setting.name]) || setting.fallback;
}

type Inputs = Record<string, ComfyInputValue>;

function withInput(inputs: Inputs, name: string, value: ComfyInputValue | null): Inputs {
  const { [name]: _replaced, ...others } = inputs;
  return value === null ? others : { ...others, [name]: value };
}

const editWorkflow =
  (id: string, change: (workflow: StudioWorkflow) => StudioWorkflow): Change =>
  (story) => ({
    ...story,
    workflows: story.workflows.map((entry) => (entry.id === id ? change(entry) : entry)),
  });

export const setShared = (workflowId: string, name: string, value: ComfyInputValue | null) =>
  editWorkflow(workflowId, (workflow) => ({
    ...workflow,
    inputs: withInput(workflow.inputs, name, value),
  }));

export const setOwn = (promptId: string, name: string, value: ComfyInputValue | null) =>
  editPrompt(promptId, (prompt) => ({ ...prompt, inputs: withInput(prompt.inputs, name, value) }));

/** Values already entered on prompts are kept, for when the setting gets its fields back. */
export const setPerPrompt = (workflowId: string, name: string, on: boolean) =>
  editWorkflow(workflowId, (workflow) => {
    const others = workflow.per_prompt.filter((entry) => entry !== name);
    return { ...workflow, per_prompt: on ? [...others, name] : others };
  });

export const setMentions = (workflowId: string, mentions: StudioMentions) =>
  editWorkflow(workflowId, (workflow) => ({ ...workflow, mentions }));

/** Settings of the same name keep their values. */
export const setPreset = (workflowId: string, preset: string, settings: readonly Setting[]) =>
  editWorkflow(workflowId, (workflow) => ({
    ...workflow,
    preset,
    per_prompt: [...new Set([...workflow.per_prompt, ...usuallyPerPrompt(settings)])],
  }));
