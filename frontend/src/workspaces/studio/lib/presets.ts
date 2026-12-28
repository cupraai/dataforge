import type { ComfyPresetSummary } from "@/shared/types";

/** The presets a story can run through: those that take the prompt it writes. */
export function studioPresets(presets: readonly ComfyPresetSummary[]): ComfyPresetSummary[] {
  return presets.filter(({ accepts_prompt }) => accepts_prompt === true);
}
