import { iconMessageSquareSparkle } from "@/shared/icons";
import {
  DEFAULT_PRESERVE_THINKING,
  DEFAULT_THINKING,
  defineOperationMeta,
  joinSummary,
  thinkingSummary,
} from "./types";

export const autoCaptionDefinition = defineOperationMeta({
  id: "auto_caption",
  group: "captions",
  icon: iconMessageSquareSparkle,
  startUi: "dialog",
  menuDescription: "Write missing captions and expand drafts with the local model.",
  requires: {
    flag: "syspromptApplies",
    reason: "Create folder instructions to enable auto-captioning.",
  },
  needs: "vision",
  undoKind: "undo",
  doneWords: ["file", "captioned"],
  timingSplit: {
    slow: [
      "success",
      "api_error",
      "parse_error",
      "frame_error",
      "too_short",
      "read_error",
      "write_error",
      "caption_changed",
    ],
    fast: ["no_caption", "skipped_long", "skipped_complete", "skipped_video", "json_error"],
  },
  defaultRemembered: {
    thinking: DEFAULT_THINKING,
    preserve_thinking: DEFAULT_PRESERVE_THINKING,
    caption_audio: false,
    caption_format: "text",
  },
  stepSummary(settings, thinkingChoices) {
    return joinSummary([
      settings.caption_format === "ideogram" && "Ideogram 4",
      thinkingSummary(settings.thinking, thinkingChoices),
      // An Ideogram 4 run never sends audio.
      settings.caption_audio && settings.caption_format === "text" && "with audio",
    ]);
  },
});
