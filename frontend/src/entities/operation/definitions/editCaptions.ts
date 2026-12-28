import { iconPencilSparkles } from "@/shared/icons";
import {
  DEFAULT_PRESERVE_THINKING,
  DEFAULT_THINKING,
  defineOperationMeta,
  joinSummary,
  quoted,
  syspromptPlacementSummary,
  thinkingSummary,
} from "./types";

export const editCaptionsDefinition = defineOperationMeta({
  id: "edit_captions",
  group: "captions",
  icon: iconPencilSparkles,
  startUi: "dialog",
  menuDescription: "Rewrite existing captions with the local model, from your instruction.",
  needs: "vision",
  undoKind: "undo",
  doneWords: ["caption", "rewritten"],
  timingSplit: {
    slow: [
      "success",
      "api_error",
      "unchanged",
      "rejected",
      "read_error",
      "write_error",
      "caption_changed",
    ],
    fast: ["no_caption"],
  },
  defaultRemembered: {
    thinking: DEFAULT_THINKING,
    preserve_thinking: DEFAULT_PRESERVE_THINKING,
    instruction: "",
    vision: false,
    sysprompt_placement: "off",
  },
  stepSummary(settings, thinkingChoices) {
    return joinSummary([
      thinkingSummary(settings.thinking, thinkingChoices),
      settings.instruction ? quoted(settings.instruction) : "No instruction",
      settings.vision && "sends media",
      syspromptPlacementSummary(settings.sysprompt_placement),
    ]);
  },
});
