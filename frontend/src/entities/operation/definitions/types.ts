import type { ReactNode } from "react";
import { THINKING_LABELS, supportedThinking } from "@/entities/service/thinking";
import { SYSPROMPT_FILENAME } from "@/shared/constants";
import type { AppIcon } from "@/shared/icons";
import { formatCount } from "@/shared/lib/format";
import type {
  Job,
  OperationId,
  RememberedSettings,
  ResizeMode,
  ServiceNeed,
  StepSettings,
  SyspromptPlacement,
  Thinking,
  UndoKind,
  WatermarkPosition,
} from "@/shared/types";

export type JobStartUi = "dialog" | "confirm";

export interface JobAvailability {
  syspromptApplies: boolean;
  hasCaptionBackup: boolean;
  comfyRunPresetsAvailable: boolean;
  comfyShowcasePresetsAvailable: boolean;
}

/** Tools menu sections by what a job changes; external tools last. */
export const JOB_GROUP_DEFINITIONS = [
  { id: "captions", label: "Captions" },
  { id: "check", label: "Check" },
  { id: "media", label: "Media" },
  { id: "files", label: "Files" },
  { id: "integrations", label: "Integrations" },
] as const;

export type JobGroup = (typeof JOB_GROUP_DEFINITIONS)[number]["id"];

export interface TimingSplit {
  /** Per-file statuses behind the expensive step: a model call, an ffmpeg run, a workflow. */
  slow: readonly string[];
  fast: readonly string[];
  /** Fast files still did real work, so their rate stands in until a slow one finishes. */
  fastIsWork?: boolean;
}

export const MEDIA_KIND_SPLIT: TimingSplit = {
  slow: ["video_success", "ffmpeg_error"],
  fast: ["image_success", "read_error", "write_error"],
  fastIsWork: true,
};

export const DEFAULT_THINKING: Thinking = "max";
export const DEFAULT_PRESERVE_THINKING = true;
export const NO_STEP_SETTINGS = "No settings";

const SUMMARY_TEXT_LIMIT = 40;

export function quoted(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const short =
    flat.length > SUMMARY_TEXT_LIMIT ? `${flat.slice(0, SUMMARY_TEXT_LIMIT - 1).trimEnd()}…` : flat;
  return `"${short}"`;
}

export function thinkingSummary(choice: Thinking, offered: readonly Thinking[]): string {
  return `Thinking ${THINKING_LABELS[supportedThinking(choice, offered)].toLowerCase()}`;
}

export function syspromptPlacementSummary(placement: SyspromptPlacement): string | null {
  return placement === "off" ? null : `${SYSPROMPT_FILENAME} ${placement}`;
}

export function formatSummarySeconds(value: number): string {
  return `${Number(value.toFixed(2))} s`;
}

export function frameRateSummary(rate: number | null | undefined): string | null {
  return rate ? `${rate} fps` : null;
}

export function joinSummary(parts: Array<string | null | false | undefined>): string {
  return parts.filter(Boolean).join(" · ");
}

/** A watermark's mark, lowercase so "Tiled" can lead; a quoted text keeps its own case. */
export function watermarkMark(label: string, position: WatermarkPosition): string {
  if (position === "tiled") return `Tiled ${label}`;
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export const RESIZE_MODE_LABELS: Record<ResizeMode, string> = {
  larger: "only larger",
  smaller: "only smaller",
  both: "larger and smaller",
};

export function pluralCount(count: number, one: string, many = `${one}s`): string {
  return `${formatCount(count)} ${count === 1 ? one : many}`;
}

export function jobStat(job: Job, key: string): number {
  return job.stats?.[key] ?? 0;
}

/** How a job reads in Activity, whether it was started from the menus or by its workspace. */
export interface JobDefinition {
  icon: AppIcon;
  /** What a job did to the files it finished: the noun it counts, and the verb. */
  doneWords: readonly ["file" | "caption" | "prompt", string];
  /** The one fact beyond the file mix; a clean result only for a completed scan. */
  headline?: (job: Job, completed: boolean) => string | null;
  /** True when every file costs about the same, so elapsed/processed predicts the rest. */
  steadyRate?: boolean;
  timingSplit?: TimingSplit;
}

export interface OperationDefinition<Id extends OperationId = OperationId> extends JobDefinition {
  id: Id;
  group: JobGroup;
  startUi: JobStartUi;
  menuDescription: string;
  /** Replaces menuDescription in the workflow step library. */
  stepDescription?: string;
  confirm?: {
    title: string;
    description: () => ReactNode;
    confirmLabel: string;
  };
  requires?: { flag: keyof JobAvailability; reason: string };
  /** Frame-0 metadata fallback before `GET /api/operations/catalog` resolves. */
  needs?: ServiceNeed;
  undoKind: UndoKind;
  /** Default remembered settings for this job, when it persists folder preferences. */
  defaultRemembered?: Id extends keyof RememberedSettings ? RememberedSettings[Id] : never;
  /** One-line workflow step summary; shared by Activity and workflow step cards. */
  stepSummary?: Id extends keyof StepSettings
    ? (settings: StepSettings[Id], thinkingChoices: readonly Thinking[]) => string
    : never;
}

export function defineOperationMeta<Id extends OperationId, const Ui extends JobStartUi>(
  definition: OperationDefinition<Id> & { startUi: Ui },
): OperationDefinition<Id> & { startUi: Ui } {
  return definition;
}
