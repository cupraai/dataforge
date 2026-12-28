import { iconStamp } from "@/shared/icons";
import { defineOperationMeta, joinSummary, MEDIA_KIND_SPLIT, quoted, watermarkMark } from "./types";

export const watermarkDefinition = defineOperationMeta({
  id: "watermark",
  group: "media",
  icon: iconStamp,
  startUi: "dialog",
  menuDescription: "Add a watermark to media files.",
  undoKind: "none",
  doneWords: ["file", "marked"],
  timingSplit: MEDIA_KIND_SPLIT,
  defaultRemembered: {
    text_enabled: true,
    text: "",
    size: "medium",
    opacity: 50,
    position: "bottom_right",
    image_enabled: false,
    image_size: "medium",
    image_opacity: 100,
    image_position: "top_right",
    strip_metadata: false,
  },
  stepSummary(settings) {
    return (
      joinSummary([
        settings.text_enabled &&
          watermarkMark(settings.text ? quoted(settings.text) : "text", settings.position),
        settings.image_enabled && watermarkMark("image", settings.image_position),
        settings.strip_metadata && "strips metadata",
      ]) || "Nothing enabled"
    );
  },
});
