import { iconMessageSquareText } from "@/shared/icons";
import { defineOperationMeta, joinSummary, quoted } from "./types";

export const setCaptionsDefinition = defineOperationMeta({
  id: "set_captions",
  group: "captions",
  icon: iconMessageSquareText,
  startUi: "dialog",
  menuDescription: "Write the same caption text to media files.",
  undoKind: "undo",
  doneWords: ["file", "captioned"],
  steadyRate: true,
  defaultRemembered: { caption: "", caption_format: "text" },
  stepSummary(settings) {
    return joinSummary([
      settings.caption ? quoted(settings.caption) : "Empty caption",
      settings.caption_format === "ideogram" && "Ideogram 4",
      settings.overwrite ? "replaces existing captions" : "only where missing",
    ]);
  },
});
