import type {
  ComfyPresetSummary,
  StudioPart,
  StudioProject,
  StudioPrompt,
  StudioReference,
} from "@/shared/types";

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
    workflows: [{ id: "w1", preset: "story_refs", inputs: {}, per_prompt: ["Seed"] }],
    references: [],
    items: [],
    shared_text: "",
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
      { name: "Image 1", kind: "image" },
      { name: "Image 2", kind: "image" },
      { name: "Image 3", kind: "image" },
      { name: "Video 1", kind: "video" },
      { name: "Audio 1", kind: "audio" },
    ],
    ...patch,
  };
}
