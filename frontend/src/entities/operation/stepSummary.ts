import { THINKING_LABELS, supportedThinking } from "@/features/automation/lib/thinking";
import { SYSPROMPT_FILENAME } from "@/shared/constants";
import type {
  ResizeMode,
  SyspromptPlacement,
  Thinking,
  WatermarkPosition,
  WorkflowStep,
} from "@/shared/types";

const SUMMARY_TEXT_LIMIT = 40;

/** A step whose job takes no settings. */
export const NO_STEP_SETTINGS = "No settings";

function quoted(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const short =
    flat.length > SUMMARY_TEXT_LIMIT ? `${flat.slice(0, SUMMARY_TEXT_LIMIT - 1).trimEnd()}…` : flat;
  return `"${short}"`;
}

function thinking(choice: Thinking, offered: readonly Thinking[]): string {
  return `Thinking ${THINKING_LABELS[supportedThinking(choice, offered)].toLowerCase()}`;
}

function syspromptPlacement(placement: SyspromptPlacement): string | null {
  return placement === "off" ? null : `${SYSPROMPT_FILENAME} ${placement}`;
}

function seconds(value: number): string {
  return `${Number(value.toFixed(2))} s`;
}

const RESIZE_MODE_LABELS: Record<ResizeMode, string> = {
  larger: "only larger",
  smaller: "only smaller",
  both: "larger and smaller",
};

function frameRate(rate: number | null | undefined): string | null {
  return rate ? `${rate} fps` : null;
}

function join(parts: Array<string | null | false | undefined>): string {
  return parts.filter(Boolean).join(" · ");
}

/** A watermark's mark, lowercase so "Tiled" can lead; a quoted text keeps its own case. */
function watermarkMark(label: string, position: WatermarkPosition): string {
  if (position === "tiled") return `Tiled ${label}`;
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/**
 * One line saying what a step will do with its settings, for step cards and the run dialog.
 * Given the loaded model's thinking choices, it names the one the step gets from them.
 */
export function stepSummary(step: WorkflowStep, thinkingChoices: readonly Thinking[] = []): string {
  switch (step.job_type) {
    case "auto_caption": {
      const s = step.settings;
      return join([
        s.caption_format === "ideogram" && "Ideogram 4",
        thinking(s.thinking, thinkingChoices),
        // An Ideogram 4 run never sends audio.
        s.caption_audio && s.caption_format === "text" && "with audio",
      ]);
    }
    case "set_captions": {
      const s = step.settings;
      return join([
        s.caption ? quoted(s.caption) : "Empty caption",
        s.caption_format === "ideogram" && "Ideogram 4",
        s.overwrite ? "replaces existing captions" : "only where missing",
      ]);
    }
    case "replace_captions": {
      const s = step.settings;
      const edit =
        s.mode === "prepend"
          ? `Prepend ${quoted(s.replacement)}`
          : s.mode === "append"
            ? `Append ${quoted(s.replacement)}`
            : `${quoted(s.search)} → ${quoted(s.replacement)}`;
      return join([edit, s.use_regex && "regex", s.case_sensitive && "match case"]);
    }
    case "find_duplicates":
      return `${step.settings.threshold[0].toUpperCase()}${step.settings.threshold.slice(1)} matches`;
    case "check_quality": {
      const s = step.settings;
      return join([
        `Images at ${s.resolution} px`,
        `video at ${s.video_resolution} px and ${s.fps} fps`,
        `clips ${seconds(s.min_seconds)} to ${seconds(s.max_seconds)}`,
      ]);
    }
    case "batch_rename":
      return `${step.settings.stem || "Unnamed"}, numbered from ${step.settings.start_number}`;
    case "verify_captions": {
      const s = step.settings;
      return join([
        thinking(s.thinking, thinkingChoices),
        s.instruction && quoted(s.instruction),
        syspromptPlacement(s.sysprompt_placement),
      ]);
    }
    case "edit_captions": {
      const s = step.settings;
      return join([
        thinking(s.thinking, thinkingChoices),
        s.instruction ? quoted(s.instruction) : "No instruction",
        s.vision && "sends media",
        syspromptPlacement(s.sysprompt_placement),
      ]);
    }
    case "watermark": {
      const s = step.settings;
      return (
        join([
          s.text_enabled && watermarkMark(s.text ? quoted(s.text) : "text", s.position),
          s.image_enabled && watermarkMark("image", s.image_position),
          s.strip_metadata && "strips metadata",
        ]) || "Nothing enabled"
      );
    }
    case "auto_adjust": {
      const s = step.settings;
      if (s.reset_adjustments) return "Resets color adjustments";
      return s.replace_adjustments ? "Replaces earlier adjustments" : "Keeps earlier adjustments";
    }
    case "resize": {
      const s = step.settings;
      if (s.reset_size) return "Resets the size";
      return join([
        `${s.megapixels} MP`,
        `multiple of ${s.multiple}`,
        RESIZE_MODE_LABELS[s.mode],
        frameRate(s.frame_rate),
      ]);
    }
    case "split_video": {
      const s = step.settings;
      return join([
        s.mode === "scenes"
          ? `At scene changes (${s.sensitivity}), up to ${seconds(s.longest_seconds)}`
          : `Every ${seconds(s.interval_seconds)}`,
        s.shortest_seconds > 0 && `at least ${seconds(s.shortest_seconds)}`,
        frameRate(s.frame_rate),
      ]);
    }
    case "trim_video": {
      const s = step.settings;
      if (s.reset_trim) return "Clears the trim";
      return `Up to ${seconds(s.max_seconds)}, keeps the ${s.keep}`;
    }
    case "comfy_run": {
      const s = step.settings;
      return join([
        s.preset ? quoted(s.preset) : "No preset",
        s.seed !== null && s.seed !== undefined && `seed ${s.seed}`,
      ]);
    }
    case "strip_metadata":
    case "backup_captions":
    case "restore_captions":
      return NO_STEP_SETTINGS;
    case "check_caption_rules":
      return "This folder's rules";
  }
}
