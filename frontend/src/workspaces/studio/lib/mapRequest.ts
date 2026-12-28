import { STUDIO_SEED_INPUT, STUDIO_SOURCE_SLOT } from "@/shared/constants";
import type { ComfyWorkflowMapRequest, GalleryItem, StudioWorkflow } from "@/shared/types";
import { filledSlots, type SlotGroup } from "./slots";
import type { Prompt, Story } from "./story";

/** The workflow as a prompt runs it, for its map; without a prompt, as it is shared. */
export function mapRequest(
  story: Story,
  prompt: Prompt | undefined,
  workflow: StudioWorkflow,
  groups: readonly SlotGroup[],
  files: ReadonlyMap<string, GalleryItem> | null,
): ComfyWorkflowMapRequest {
  const own = Object.entries(prompt?.inputs ?? {}).filter(([name]) =>
    workflow.per_prompt.includes(name),
  );
  const { [STUDIO_SEED_INPUT]: seed, ...inputs } = {
    ...workflow.inputs,
    ...Object.fromEntries(own),
  };
  const references: Record<string, string> = {};
  const rows = prompt ? filledSlots(prompt, groups, story.references) : [];
  for (const [group, row] of rows.entries()) {
    for (const [index, slot] of row.entries()) {
      const path = slot && files?.get(slot.reference.file)?.file.path;
      if (path) references[groups[group].slots[index].key] = path;
    }
  }
  const { [STUDIO_SOURCE_SLOT]: start, ...named } = references;
  return {
    preset: workflow.preset,
    mode: "generate",
    prompt_text: [prompt?.text, story.shared_text].filter((text) => text?.trim()).join("\n\n"),
    seed: typeof seed === "number" ? seed : null,
    inputs,
    start_path: start ?? null,
    references: named,
  };
}
