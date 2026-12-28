import { DEFAULT_COMFY_GENERATE_COUNT } from "@/shared/constants";
import { iconWorkflow } from "@/shared/icons";
import { defineOperationMeta, joinSummary, quoted } from "./types";

export const comfyRunDefinition = defineOperationMeta({
  id: "comfy_run",
  group: "integrations",
  icon: iconWorkflow,
  startUi: "dialog",
  menuDescription: "Edit files for review, or make new ones, with a ComfyUI workflow.",
  // A step can only use a preset that edits files.
  stepDescription: "Edit files for review with a ComfyUI workflow.",
  requires: {
    flag: "comfyRunPresetsAvailable",
    reason: "No ComfyUI workflow presets are available. Add one to the presets folder.",
  },
  needs: "comfy",
  undoKind: "none",
  doneWords: ["file", "processed"],
  // Only an edit counts the fast ones; a generation's counts are all slow.
  timingSplit: {
    slow: ["success", "comfy_error", "write_error"],
    fast: ["skipped", "read_error"],
  },
  defaultRemembered: {
    preset: "",
    overwrite_candidates: false,
    count: DEFAULT_COMFY_GENERATE_COUNT,
    name_prefix: "",
    caption_from_prompt: false,
    by_preset: {},
  },
  stepSummary(settings) {
    return joinSummary([
      settings.preset ? quoted(settings.preset) : "No preset",
      settings.seed !== null && settings.seed !== undefined && `seed ${settings.seed}`,
    ]);
  },
});
