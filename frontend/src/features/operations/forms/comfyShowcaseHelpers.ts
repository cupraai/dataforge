import type { ComfyShowcaseItem } from "@/shared/types";

export function createBlankShowcaseItem(): ComfyShowcaseItem {
  return {
    label: "",
    enabled: true,
    prompt_text: "",
    subject_strength: 1,
    loras: [],
    seed: null,
    inputs: {},
    source_path: null,
  };
}
