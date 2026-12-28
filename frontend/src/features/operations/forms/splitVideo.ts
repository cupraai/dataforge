import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import { defineOperation } from "@/features/operations/defineOperation";
import { joinSummaryParts } from "@/features/operations/forms/captionHelpers";
import { formatFrameRate, formatSeconds } from "@/features/operations/forms/editingHelpers";
import { SplitVideoForm } from "@/features/operations/forms/SplitVideoForm";
import { CLIPS_DIR_NAME, MAX_SPLIT_CLIP_SECONDS, MIN_SPLIT_CLIP_SECONDS } from "@/shared/constants";
import { iconScissors } from "@/shared/icons";
import type { SplitVideoJobSettings } from "@/shared/types";

const DEFAULT_SPLIT_VIDEO = emptyAutomationSettings("").split_video;

function validClipLength(value: number): boolean {
  return (
    Number.isFinite(value) && value >= MIN_SPLIT_CLIP_SECONDS && value <= MAX_SPLIT_CLIP_SECONDS
  );
}

export const splitVideoOperation = defineOperation({
  id: "split_video",
  icon: iconScissors,
  group: "media",
  description: `Cuts each video into MP4 clips in a ${CLIPS_DIR_NAME}/ subfolder. The videos stay as they are.`,
  Form: SplitVideoForm,
  usesServerPlan: true,

  toDraft(saved): SplitVideoJobSettings {
    return { ...DEFAULT_SPLIT_VIDEO, ...saved, frame_rate: saved.frame_rate ?? null };
  },

  fromRun(settings): SplitVideoJobSettings {
    return { ...DEFAULT_SPLIT_VIDEO, frame_rate: null, ...settings };
  },

  problem(draft): string | null {
    const active = draft.mode === "scenes" ? draft.longest_seconds : draft.interval_seconds;
    if (!validClipLength(active)) {
      return `Clip length must be ${MIN_SPLIT_CLIP_SECONDS} to ${MAX_SPLIT_CLIP_SECONDS} s.`;
    }
    if (
      !Number.isFinite(draft.shortest_seconds) ||
      draft.shortest_seconds < 0 ||
      draft.shortest_seconds > MAX_SPLIT_CLIP_SECONDS
    ) {
      return `Shortest clip must be 0 to ${MAX_SPLIT_CLIP_SECONDS} s.`;
    }
    if (draft.shortest_seconds > active) {
      return "The shortest clip is longer than the clip length.";
    }
    return null;
  },

  toSettings(draft, context): SplitVideoJobSettings {
    const remembered = context.saved?.split_video;
    return {
      ...draft,
      longest_seconds:
        draft.mode === "scenes"
          ? draft.longest_seconds
          : (remembered?.longest_seconds ??
            (validClipLength(draft.longest_seconds)
              ? draft.longest_seconds
              : DEFAULT_SPLIT_VIDEO.longest_seconds)),
      interval_seconds:
        draft.mode === "interval"
          ? draft.interval_seconds
          : (remembered?.interval_seconds ??
            (validClipLength(draft.interval_seconds)
              ? draft.interval_seconds
              : DEFAULT_SPLIT_VIDEO.interval_seconds)),
    };
  },

  toStep(draft): SplitVideoJobSettings {
    return { ...draft };
  },

  summary(settings): string {
    return joinSummaryParts([
      settings.mode === "scenes"
        ? `At scene changes (${settings.sensitivity}), up to ${formatSeconds(settings.longest_seconds)}`
        : `Every ${formatSeconds(settings.interval_seconds)}`,
      settings.shortest_seconds > 0 && `at least ${formatSeconds(settings.shortest_seconds)}`,
      formatFrameRate(settings.frame_rate),
    ]);
  },
});
