import { iconReplace } from "@/shared/icons";
import { defineOperationMeta, joinSummary, quoted } from "./types";

export const replaceCaptionsDefinition = defineOperationMeta({
  id: "replace_captions",
  group: "captions",
  icon: iconReplace,
  startUi: "dialog",
  menuDescription: "Search and replace, prepend, or append text across captions.",
  undoKind: "undo",
  doneWords: ["caption", "changed"],
  steadyRate: true,
  defaultRemembered: {
    mode: "replace",
    search: "",
    replacement: "",
    use_regex: false,
    case_sensitive: false,
  },
  stepSummary(settings) {
    const edit =
      settings.mode === "prepend"
        ? `Prepend ${quoted(settings.replacement)}`
        : settings.mode === "append"
          ? `Append ${quoted(settings.replacement)}`
          : `${quoted(settings.search)} → ${quoted(settings.replacement)}`;
    return joinSummary([
      edit,
      settings.use_regex && "regex",
      settings.case_sensitive && "match case",
    ]);
  },
});
