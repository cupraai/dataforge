import { DEFAULT_TRIM_LENGTH_SECONDS } from "@/entities/operation/automationPreferences";
import { defineOperation } from "@/features/operations/defineOperation";
import { TrimVideoForm, TrimVideoSample } from "@/features/operations/forms/TrimVideoForm";
import { MAX_TRIM_LENGTH_SECONDS, MIN_TRIM_LENGTH_SECONDS } from "@/shared/constants";
import { iconTimer } from "@/shared/icons";
import type { TrimVideoRunSettings } from "@/shared/types";

function validTrimSeconds(value: number): boolean {
  return (
    Number.isFinite(value) && value >= MIN_TRIM_LENGTH_SECONDS && value <= MAX_TRIM_LENGTH_SECONDS
  );
}

function formatSeconds(value: number): string {
  return `${Number(value.toFixed(2))} s`;
}

export const trimVideoOperation = defineOperation({
  id: "trim_video",
  icon: iconTimer,
  group: "media",
  description: "Shortens videos that play longer than a length.",
  Form: TrimVideoForm,
  Sample: TrimVideoSample,
  usesServerPlan: true,

  toDraft(saved): TrimVideoRunSettings {
    return {
      max_seconds: saved.max_seconds ?? DEFAULT_TRIM_LENGTH_SECONDS,
      keep: saved.keep ?? "start",
      reset_trim: false,
    };
  },

  fromRun(settings): TrimVideoRunSettings {
    return {
      max_seconds: settings.max_seconds ?? DEFAULT_TRIM_LENGTH_SECONDS,
      keep: settings.keep ?? "start",
      reset_trim: Boolean(settings.reset_trim),
    };
  },

  problem(draft): string | null {
    if (draft.reset_trim) return null;
    if (!validTrimSeconds(draft.max_seconds)) {
      return `Longest length must be ${MIN_TRIM_LENGTH_SECONDS} to ${MAX_TRIM_LENGTH_SECONDS} s.`;
    }
    return null;
  },

  toSettings(draft, context): TrimVideoRunSettings {
    if (draft.reset_trim) {
      const remembered = context.saved?.trim_video;
      const fallbackMax = validTrimSeconds(draft.max_seconds)
        ? draft.max_seconds
        : DEFAULT_TRIM_LENGTH_SECONDS;
      return {
        max_seconds: remembered?.max_seconds ?? fallbackMax,
        keep: remembered?.keep ?? draft.keep,
        reset_trim: true,
      };
    }
    return {
      max_seconds: draft.max_seconds,
      keep: draft.keep,
      reset_trim: false,
    };
  },

  toStep(draft): TrimVideoRunSettings {
    return {
      max_seconds: draft.max_seconds,
      keep: draft.keep,
      reset_trim: Boolean(draft.reset_trim),
    };
  },

  summary(settings): string {
    if (settings.reset_trim) return "Clears the trim";
    return `Up to ${formatSeconds(settings.max_seconds)}, keeps the ${settings.keep}`;
  },
});
