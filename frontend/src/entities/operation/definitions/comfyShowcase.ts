import { iconComfyUi } from "@/shared/icons";
import { defineOperationMeta } from "./types";

export const comfyShowcaseDefinition = defineOperationMeta({
  id: "comfy_showcase",
  group: "integrations",
  icon: iconComfyUi,
  startUi: "dialog",
  menuDescription: "Create a showcase for a LoRA or compare LoRA versions with a ComfyUI workflow.",
  requires: {
    flag: "comfyShowcasePresetsAvailable",
    reason: "No ComfyUI preset loads a model to add LoRAs to. Add one to the presets folder.",
  },
  needs: "comfy",
  undoKind: "none",
  doneWords: ["file", "made"],
  timingSplit: { slow: ["success", "comfy_error", "write_error"], fast: [] },
  defaultRemembered: {
    preset: "",
    items: [],
    subject_loras: [],
    name_prefix: "",
    caption_from_prompt: false,
    make_sheet: false,
  },
});
