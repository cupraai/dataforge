import { CAPTION_RULES_FILENAME, CLIPS_DIR_NAME, JOB_TYPE_LABELS } from "@/shared/constants";
import type { ReactNode } from "react";
import type { AppIcon } from "@/shared/icons";
import {
  iconAiToolkit,
  iconArchive,
  iconArchiveRestore,
  iconComfyUi,
  iconFilePen,
  iconCopyCheck,
  iconMessageSparkle,
  iconMessageText,
  iconMessageWarning,
  iconPencil,
  iconPencilSparkles,
  iconScaling,
  iconBadgeCheck,
  iconScissors,
  iconShredder,
  iconSpellCheck2,
  iconStamp,
  iconTimer,
  iconWandSparkles,
} from "@/shared/icons";
import { MAY_GENERATE_JOBS } from "@/features/jobs/lib/generatingJobs";
import type { JobType } from "@/shared/types";

type JobStartUi = "dialog" | "confirm";

export interface JobAvailability {
  syspromptApplies: boolean;
  hasCaptionBackup: boolean;
  comfyRunPresetsAvailable: boolean;
  comfyShowcasePresetsAvailable: boolean;
}

/** Tools menu sections by what a job changes; external tools last. */
const JOB_GROUP_DEFINITIONS = [
  { id: "captions", label: "Captions" },
  { id: "check", label: "Check" },
  { id: "media", label: "Media" },
  { id: "files", label: "Files" },
  { id: "integrations", label: "Integrations" },
] as const;

type JobGroup = (typeof JOB_GROUP_DEFINITIONS)[number]["id"];

interface JobTypeMeta {
  type: JobType;
  icon: AppIcon;
  startUi: JobStartUi;
  group: JobGroup;
  menuLabel?: string;
  menuDescription?: string;
  /** Replaces menuDescription in the workflow step library. */
  stepDescription?: string;
  confirm?: {
    title: string;
    description: () => ReactNode;
    confirmLabel: string;
  };
  requires?: { flag: keyof JobAvailability; reason: string };
}

// Entry order is menu order: the jobs filter and Quick actions list jobs in this order too.
export const JOB_TYPE_META = {
  set_captions: {
    type: "set_captions" as const,
    group: "captions" as const,
    icon: iconMessageText,
    startUi: "dialog" as const,
    menuDescription: "Write the same caption text to media files.",
  },
  auto_caption: {
    type: "auto_caption" as const,
    group: "captions" as const,
    icon: iconMessageSparkle,
    startUi: "dialog" as const,
    menuDescription: "Write missing captions and expand drafts with the local model.",
    requires: {
      flag: "syspromptApplies",
      reason: "Create folder instructions to enable auto-captioning.",
    },
  },
  replace_captions: {
    type: "replace_captions" as const,
    group: "captions" as const,
    icon: iconPencil,
    startUi: "dialog" as const,
    menuDescription: "Search and replace, prepend, or append text across captions.",
  },
  edit_captions: {
    type: "edit_captions" as const,
    group: "captions" as const,
    icon: iconPencilSparkles,
    startUi: "dialog" as const,
    menuDescription: "Rewrite existing captions with the local model, from your instruction.",
  },
  check_caption_rules: {
    type: "check_caption_rules" as const,
    group: "check" as const,
    icon: iconSpellCheck2,
    startUi: "dialog" as const,
    menuDescription: `Check captions against your ${CAPTION_RULES_FILENAME} file, no model needed.`,
  },
  verify_captions: {
    type: "verify_captions" as const,
    group: "check" as const,
    icon: iconMessageWarning,
    startUi: "dialog" as const,
    menuDescription: "Have the local model compare each caption with its media.",
  },
  find_duplicates: {
    type: "find_duplicates" as const,
    group: "check" as const,
    icon: iconCopyCheck,
    startUi: "dialog" as const,
    menuDescription: "Find duplicate and near-duplicate media and group them for review.",
  },
  check_quality: {
    type: "check_quality" as const,
    group: "check" as const,
    icon: iconBadgeCheck,
    startUi: "dialog" as const,
    menuDescription: "Flag media that would train badly: blur, noise, compression, bars, cuts.",
  },
  auto_adjust: {
    type: "auto_adjust" as const,
    group: "media" as const,
    icon: iconWandSparkles,
    startUi: "dialog" as const,
    menuDescription: "Correct exposure, contrast and color with the Adjust wand.",
  },
  resize: {
    type: "resize" as const,
    group: "media" as const,
    icon: iconScaling,
    startUi: "dialog" as const,
    menuDescription: "Scale media to a megapixel size with sides on a pixel grid, for training.",
  },
  trim_video: {
    type: "trim_video" as const,
    group: "media" as const,
    icon: iconTimer,
    startUi: "dialog" as const,
    menuDescription: "Shorten videos to a longest length, keeping the start, middle or end.",
  },
  split_video: {
    type: "split_video" as const,
    group: "media" as const,
    icon: iconScissors,
    startUi: "dialog" as const,
    menuDescription: `Cut videos into short clips in a ${CLIPS_DIR_NAME} folder, at scene changes or evenly.`,
  },
  watermark: {
    type: "watermark" as const,
    group: "media" as const,
    icon: iconStamp,
    startUi: "dialog" as const,
    menuDescription: "Add a watermark to media files.",
  },
  batch_rename: {
    type: "batch_rename" as const,
    group: "files" as const,
    icon: iconFilePen,
    startUi: "dialog" as const,
    menuDescription: "Rename media files.",
  },
  strip_metadata: {
    type: "strip_metadata" as const,
    group: "files" as const,
    icon: iconShredder,
    startUi: "confirm" as const,
    menuDescription: "Remove embedded metadata from media files.",
    confirm: {
      title: "Start strip metadata?",
      description: () => (
        <>
          Removes embedded metadata from every JPG, PNG, WebP, BMP, MP4, MOV, and M4V file in scope.
        </>
      ),
      confirmLabel: "Start strip metadata",
    },
  },
  backup_captions: {
    type: "backup_captions" as const,
    group: "files" as const,
    icon: iconArchive,
    startUi: "dialog" as const,
    menuDescription: "Copy captions into the .backup folder.",
  },
  restore_captions: {
    type: "restore_captions" as const,
    group: "files" as const,
    icon: iconArchiveRestore,
    startUi: "dialog" as const,
    menuDescription: "Bring captions back from the .backup folder.",
    requires: { flag: "hasCaptionBackup", reason: "No caption backup in this folder." },
  },
  comfy_run: {
    type: "comfy_run" as const,
    group: "integrations" as const,
    icon: iconComfyUi,
    startUi: "dialog" as const,
    menuDescription: "Edit files for review, or make new ones, with a ComfyUI workflow.",
    // A step can only use a preset that edits files.
    stepDescription: "Edit files for review with a ComfyUI workflow.",
    requires: {
      flag: "comfyRunPresetsAvailable",
      reason: "No ComfyUI workflow presets are available. Add one to the presets folder.",
    },
  },
  comfy_showcase: {
    type: "comfy_showcase" as const,
    group: "integrations" as const,
    icon: iconComfyUi,
    startUi: "dialog" as const,
    menuDescription:
      "Create a showcase for a LoRA or compare LoRA versions with a ComfyUI workflow.",
    requires: {
      flag: "comfyShowcasePresetsAvailable",
      reason: "No ComfyUI preset loads a model to add LoRAs to. Add one to the presets folder.",
    },
  },
  train_lora: {
    type: "train_lora" as const,
    group: "integrations" as const,
    icon: iconAiToolkit,
    startUi: "dialog" as const,
    menuLabel: "LoRA training",
    menuDescription: "Train a LoRA on this folder with Ostris AI-Toolkit.",
  },
} satisfies Record<JobType, JobTypeMeta>;

type JobTypeWithStartUi<Ui extends JobStartUi> = {
  [K in JobType]: (typeof JOB_TYPE_META)[K]["startUi"] extends Ui ? K : never;
}[JobType];

export type ConfirmableJobType = JobTypeWithStartUi<"confirm">;

export const JOB_TYPES = Object.keys(JOB_TYPE_META) as JobType[];

function jobTypeMeta(type: JobType): JobTypeMeta {
  return JOB_TYPE_META[type];
}

export const JOB_GROUPS: Array<{
  id: JobGroup;
  label: string;
  types: JobType[];
}> = JOB_GROUP_DEFINITIONS.map((group) => ({
  id: group.id,
  label: group.label,
  types: JOB_TYPES.filter((type) => jobTypeMeta(type).group === group.id),
})).filter((group) => group.types.length > 0);

export function jobTypeLabelFor(type: JobType): string {
  return JOB_TYPE_LABELS[type];
}

/** The name a job is offered under in menus, e.g. "LoRA training". */
export function jobMenuLabelFor(type: JobType): string {
  return jobTypeMeta(type).menuLabel ?? jobTypeLabelFor(type);
}

/** What a job does as a workflow step. */
export function jobStepDescriptionFor(type: JobType): string | undefined {
  const meta = jobTypeMeta(type);
  return meta.stepDescription ?? meta.menuDescription;
}

export interface JobStartContext {
  hasFolder: boolean;
  /** Another start request is in flight. */
  starting: boolean;
  /** Files in scope: the visible selection, or the visible results. */
  itemCount: number;
  /** Every file in the folder; LoRA training ignores the scope. */
  folderCount: number;
  availability: JobAvailability;
}

export interface JobStartBlock {
  blocked: boolean;
  /** Why, when the user can do something about it; null for transient or obvious blocks. */
  reason: string | null;
}

/** Whether a job can start now. Shared by Tools and Quick actions. */
export function jobStartBlock(type: JobType, context: JobStartContext): JobStartBlock {
  const requirement = jobTypeMeta(type).requires;
  const reason = requirement && !context.availability[requirement.flag] ? requirement.reason : null;
  // Even an empty folder can take new files.
  const emptyScope = MAY_GENERATE_JOBS.has(type)
    ? false
    : type === "train_lora"
      ? context.folderCount === 0
      : context.itemCount === 0;
  return {
    blocked: !context.hasFolder || context.starting || emptyScope || reason !== null,
    reason,
  };
}

export function jobTypeIconFor(type: JobType): AppIcon {
  return JOB_TYPE_META[type].icon;
}

export function isConfirmableJobType(type: JobType): type is ConfirmableJobType {
  return JOB_TYPE_META[type].startUi === "confirm";
}

export const JOB_START_CONFIRM: Record<ConfirmableJobType, NonNullable<JobTypeMeta["confirm"]>> = {
  strip_metadata: JOB_TYPE_META.strip_metadata.confirm,
};
