import type {
  ComfyPresetSummary,
  StudioPart,
  StudioProject,
  StudioPrompt,
  StudioRecipe,
  StudioReference,
  StudioTake,
} from "@/shared/types";
import { makeItem } from "@/test/galleryItemDialog";

export function makeReference(
  id: string,
  name: string,
  patch: Partial<StudioReference> = {},
): StudioReference {
  return {
    id,
    name,
    kind: "image",
    file: `${id}.png`,
    description: "",
    in_every_prompt: false,
    ...patch,
  };
}

export function makePrompt(id: string, patch: Partial<StudioPrompt> = {}): StudioPrompt {
  return {
    type: "prompt",
    id,
    workflow_id: "w1",
    title: "",
    text: "",
    references: {},
    inputs: {},
    ...patch,
  };
}

export function makePart(id: string, name = ""): StudioPart {
  return { type: "part", id, name };
}

export function makeStory(patch: Partial<StudioProject> = {}): StudioProject {
  return {
    format_version: 1,
    id: "story",
    name: "Harbor nights",
    revision: 1,
    created_at: "2026-01-02T10:00:00Z",
    updated_at: "2026-01-02T10:00:00Z",
    workflows: [
      { id: "w1", preset: "story_refs", inputs: {}, per_prompt: ["Seed"], mentions: "tag" },
    ],
    references: [],
    items: [],
    shared_text: "",
    output: { takes: 1, file_name: "{number}_{title}", caption: false },
    ...patch,
  };
}

/** Three image slots, one for a video and one for a sound, a length and a seed. */
export function makePreset(patch: Partial<ComfyPresetSummary> = {}): ComfyPresetSummary {
  return {
    name: "story_refs",
    accepts_prompt: true,
    accepts_seed: true,
    accepts_generation_seed: true,
    generates: true,
    source_kind: null,
    inputs: [
      { name: "Length", kind: "number", default: 5 },
      { name: "Steps", kind: "integer", default: 20 },
    ],
    references: [
      { name: "Image 1", kind: "image", tag: "Picture" },
      { name: "Image 2", kind: "image", tag: "Picture" },
      { name: "Image 3", kind: "image", tag: "Picture" },
      { name: "Video 1", kind: "video", tag: "Video" },
      { name: "Audio 1", kind: "audio", tag: "Audio" },
    ],
    ...patch,
  };
}

/** A take that was made with the prompt as it stands, unless its recipe says otherwise. */
export function makeTake(
  prompt: StudioPrompt,
  number: number,
  {
    recipe,
    ...patch
  }: Partial<Omit<StudioTake, "recipe">> & { recipe?: Partial<StudioRecipe> } = {},
): StudioTake {
  return {
    format_version: 1,
    id: `${prompt.id}-take${number}`,
    project_id: "story",
    prompt_id: prompt.id,
    number,
    created_at: `2026-01-02T1${number}:00:00Z`,
    seconds: 60,
    seed: 100 + number,
    text: prompt.text,
    recipe: {
      preset: "story_refs",
      text: prompt.text,
      shared_text: "",
      references: {},
      inputs: { Length: 5, Steps: 20 },
      seed: null,
      ...recipe,
    },
    item: makeItem(`${prompt.id}_take${number}.png`),
    ...patch,
  };
}
