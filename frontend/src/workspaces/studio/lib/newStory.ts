/** Projects, references and prompts as they start out. */
import { MAX_STUDIO_TEXT_LENGTH, STUDIO_DEFAULT_FILE_NAME } from "@/shared/constants";
import { newId } from "@/shared/lib/newId";
import { loadableKind } from "@/entities/asset/model/loadableKind";
import type { ComfyPresetSummary, GalleryItem, StudioReference } from "@/shared/types";
import { mentionedIn, nameFromFile } from "./mentions";
import { presetSettings, usuallyPerPrompt } from "./settings";
import { plugAnywhere, type SlotGroup } from "./slots";
import { newPrompt, type Prompt, type Story } from "./story";

/** The files as references, named after them and apart from the ones there are. */
export function referencesFor(
  items: readonly GalleryItem[],
  existing: readonly StudioReference[] = [],
): StudioReference[] {
  const names = existing.map(({ name }) => name);
  return items.flatMap(({ file }) => {
    const kind = loadableKind(file.media_type);
    if (!kind) return [];
    const name = nameFromFile(file.name, names);
    names.push(name);
    return [{ id: newId(), name, kind, file: file.name, description: "", in_every_prompt: false }];
  });
}

export function newStory({
  name,
  preset,
  files,
}: {
  name: string;
  preset: ComfyPresetSummary;
  /** The folder's files to start with. */
  files: readonly GalleryItem[];
}): Story {
  const now = new Date().toISOString();
  return {
    format_version: 1,
    id: newId(),
    name,
    revision: 0,
    created_at: now,
    updated_at: now,
    workflows: [
      {
        id: newId(),
        preset: preset.name,
        inputs: {},
        per_prompt: usuallyPerPrompt(presetSettings(preset)),
        mentions: "tag",
      },
    ],
    references: referencesFor(files),
    items: [],
    shared_text: "",
    output: { takes: 1, file_name: STUDIO_DEFAULT_FILE_NAME, caption: false },
  };
}

/** Plugs in what the text names, as far as there is room. */
export function plugMentions(
  prompt: Prompt,
  groups: readonly SlotGroup[],
  references: readonly StudioReference[],
): Prompt {
  return mentionedIn(prompt.text, references).reduce(
    (next, reference) => plugAnywhere(next, groups, reference),
    prompt,
  );
}

/** One prompt per paragraph. */
export function promptsFromText(
  text: string,
  workflowId: string,
  groups: readonly SlotGroup[],
  references: readonly StudioReference[],
): Prompt[] {
  return text
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim().slice(0, MAX_STUDIO_TEXT_LENGTH))
    .filter(Boolean)
    .map((paragraph) => plugMentions(newPrompt(workflowId, paragraph), groups, references));
}
