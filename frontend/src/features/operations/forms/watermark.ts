import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import { defineOperation } from "@/features/operations/defineOperation";
import {
  hasControlChars,
  joinSummaryParts,
  quotedSummaryText,
} from "@/features/operations/forms/captionHelpers";
import { WatermarkForm, WatermarkSample } from "@/features/operations/forms/WatermarkForm";
import { iconStamp } from "@/shared/icons";
import type { WatermarkJobSettings, WatermarkPosition } from "@/shared/types";

const DEFAULT_WATERMARK = emptyAutomationSettings("").watermark;

/** A watermark's mark, lowercase so "Tiled" can lead; a quoted text keeps its own case. */
function watermarkMark(label: string, position: WatermarkPosition): string {
  if (position === "tiled") return `Tiled ${label}`;
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export const watermarkOperation = defineOperation({
  id: "watermark",
  icon: iconStamp,
  group: "media",
  description: "Writes marked copies into watermarked/. The sources stay as they are.",
  Form: WatermarkForm,
  Sample: WatermarkSample,
  usesServerPlan: true,

  toDraft(saved): WatermarkJobSettings {
    return { ...DEFAULT_WATERMARK, ...saved };
  },

  fromRun(settings): WatermarkJobSettings {
    return { ...DEFAULT_WATERMARK, ...settings };
  },

  problem(draft, context): string | null {
    if (!draft.text_enabled && !draft.image_enabled) return "Turn on the text or the image.";
    if (draft.text_enabled) {
      if (!draft.text.trim()) return "Enter the watermark text.";
      if (hasControlChars(draft.text)) return "Watermark text cannot contain control characters.";
    }
    if (draft.image_enabled && context.watermarkImageReady === false) {
      return "Choose a PNG for the watermark.";
    }
    return null;
  },

  toSettings(draft): WatermarkJobSettings {
    return { ...draft, text: draft.text.trim() };
  },

  toStep(draft): WatermarkJobSettings {
    return { ...draft };
  },

  summary(settings): string {
    return (
      joinSummaryParts([
        settings.text_enabled &&
          watermarkMark(
            settings.text ? quotedSummaryText(settings.text) : "text",
            settings.position,
          ),
        settings.image_enabled && watermarkMark("image", settings.image_position),
        settings.strip_metadata && "strips metadata",
      ]) || "Nothing enabled"
    );
  },
});
