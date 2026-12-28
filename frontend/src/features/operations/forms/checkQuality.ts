import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import { defineOperation } from "@/features/operations/defineOperation";
import { joinSummaryParts } from "@/features/operations/forms/captionHelpers";
import { CheckQualityForm } from "@/features/operations/forms/CheckQualityForm";
import { formatSeconds } from "@/features/operations/forms/editingHelpers";
import {
  MAX_QUALITY_CLIP_SECONDS,
  MAX_QUALITY_RESOLUTION,
  MIN_QUALITY_RESOLUTION,
} from "@/shared/constants";
import { iconOctagonAlert } from "@/shared/icons";
import type { CheckQualityJobSettings } from "@/shared/types";

const DEFAULT_CHECK_QUALITY = emptyAutomationSettings("").check_quality;

export const checkQualityOperation = defineOperation({
  id: "check_quality",
  icon: iconOctagonAlert,
  group: "check",
  description:
    "Judges each picture and video at the size and frame rate AI-Toolkit will train it at. Files are not changed.",
  Form: CheckQualityForm,
  usesServerPlan: true,

  toDraft(saved): CheckQualityJobSettings {
    return { ...DEFAULT_CHECK_QUALITY, ...saved };
  },

  fromRun(settings): CheckQualityJobSettings {
    return { ...DEFAULT_CHECK_QUALITY, ...settings };
  },

  problem(draft): string | null {
    if (
      !Number.isInteger(draft.resolution) ||
      draft.resolution < MIN_QUALITY_RESOLUTION ||
      draft.resolution > MAX_QUALITY_RESOLUTION
    ) {
      return `Image resolution must be ${MIN_QUALITY_RESOLUTION} to ${MAX_QUALITY_RESOLUTION} px.`;
    }
    if (
      !Number.isInteger(draft.video_resolution) ||
      draft.video_resolution < MIN_QUALITY_RESOLUTION ||
      draft.video_resolution > MAX_QUALITY_RESOLUTION
    ) {
      return `Video resolution must be ${MIN_QUALITY_RESOLUTION} to ${MAX_QUALITY_RESOLUTION} px.`;
    }
    if (
      !Number.isFinite(draft.min_seconds) ||
      draft.min_seconds < 0 ||
      draft.min_seconds > MAX_QUALITY_CLIP_SECONDS
    ) {
      return `Shortest clip must be 0 to ${MAX_QUALITY_CLIP_SECONDS} s.`;
    }
    if (
      !Number.isFinite(draft.max_seconds) ||
      draft.max_seconds <= 0 ||
      draft.max_seconds > MAX_QUALITY_CLIP_SECONDS
    ) {
      return `Longest clip must be above 0 and at most ${MAX_QUALITY_CLIP_SECONDS} s.`;
    }
    if (draft.min_seconds > draft.max_seconds) {
      return "The shortest clip is longer than the longest.";
    }
    return null;
  },

  toSettings(draft): CheckQualityJobSettings {
    return { ...draft };
  },

  toStep(draft): CheckQualityJobSettings {
    return { ...draft };
  },

  summary(settings): string {
    return joinSummaryParts([
      `Images at ${settings.resolution} px`,
      `video at ${settings.video_resolution} px and ${settings.fps} fps`,
      `clips ${formatSeconds(settings.min_seconds)} to ${formatSeconds(settings.max_seconds)}`,
    ]);
  },
});
