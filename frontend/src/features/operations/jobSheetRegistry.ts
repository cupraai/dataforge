import {
  AUDIO_EXTENSIONS,
  CAPTION_BACKUP_DIR_NAME,
  CLIPS_DIR_NAME,
  COMFY_CAPTION_TOKEN,
  GIF_EXTENSION,
  IMAGE_EDIT_EXTENSIONS,
  MAX_COMFY_GENERATE_COUNT,
  MAX_COMFY_GENERATE_PREFIX_LENGTH,
  MAX_QUALITY_CLIP_SECONDS,
  MAX_QUALITY_RESOLUTION,
  MAX_RESIZE_MEGAPIXELS,
  MAX_RESIZE_MULTIPLE,
  MAX_SPLIT_CLIP_SECONDS,
  MIN_QUALITY_RESOLUTION,
  MIN_SPLIT_CLIP_SECONDS,
  STAGING_DIR_NAME,
  VIDEO_EDIT_EXTENSIONS,
  VIDEO_EXTENSIONS,
} from "@/shared/constants";
import {
  emptyAutomationSettings,
  type AutomationSettings,
} from "@/entities/operation/automationPreferences";
import { fitScale, fittedSize, type FitSize } from "@/entities/edit/sizeFit";
import type { ComfyRunSheetDraft, OperationDrafts } from "@/features/operations/defineOperation";
import { autoCaptionOperation } from "@/features/operations/forms/autoCaption";
import { backupCaptionsOperation } from "@/features/operations/forms/backupCaptions";
import { batchRenameOperation } from "@/features/operations/forms/batchRename";
import { hasControlChars } from "@/features/operations/forms/captionHelpers";
import { checkCaptionRulesOperation } from "@/features/operations/forms/checkCaptionRules";
import { editCaptionsOperation } from "@/features/operations/forms/editCaptions";
import { replaceCaptionsOperation } from "@/features/operations/forms/replaceCaptions";
import { restoreCaptionsOperation } from "@/features/operations/forms/restoreCaptions";
import { setCaptionsOperation } from "@/features/operations/forms/setCaptions";
import { trimVideoOperation } from "@/features/operations/forms/trimVideo";
import { verifyCaptionsOperation } from "@/features/operations/forms/verifyCaptions";
import {
  makeOutcomeTick,
  type JobOutcomePlan,
  type LegendTone,
  type OutcomeLegendEntry,
} from "@/features/operations/operationPlan";
import type {
  AutoAdjustRunSettings,
  AutoCaptionJobSettings,
  BatchRenameJobSettings,
  CheckQualityJobSettings,
  ComfyPresetSummary,
  ComfyRunMode,
  ComfyShowcaseItem,
  ComfyShowcaseJobSettings,
  DuplicateThreshold,
  EditCaptionsRunSettings,
  GalleryItem,
  JobType,
  ReplaceCaptionsRunSettings,
  ResizePreviewResponse,
  ResizeRunSettings,
  ResizeSource,
  SetCaptionsRunSettings,
  SizeFit,
  SplitVideoJobSettings,
  TrimVideoRunSettings,
  VerifyCaptionsJobSettings,
  WatermarkJobSettings,
} from "@/shared/types";

export type LegacyOperationId =
  | "find_duplicates"
  | "check_quality"
  | "auto_adjust"
  | "resize"
  | "split_video"
  | "watermark"
  | "strip_metadata"
  | "comfy_run"
  | "comfy_showcase";
export type JobUndoKind = "undo" | "originals" | "none" | "irreversible";
export type JobServiceNeed = "vision" | "comfy";

export interface JobSheetMeta {
  type: JobType;
  description: string;
  needs?: JobServiceNeed;
  undoKind: JobUndoKind;
}

/** Descriptions, service needs, and undoability shown in the unified Job sheet. */
export const JOB_SHEET_META: Record<JobType, JobSheetMeta> = {
  auto_caption: {
    type: "auto_caption",
    description:
      "Writes missing captions and expands short drafts, using the picture and this folder's system prompt.",
    needs: "vision",
    undoKind: "undo",
  },
  set_captions: {
    type: "set_captions",
    description: "Gives every file the same caption.",
    undoKind: "undo",
  },
  replace_captions: {
    type: "replace_captions",
    description: "Swaps text in every caption, or adds text to the start or end.",
    undoKind: "undo",
  },
  edit_captions: {
    type: "edit_captions",
    description: "A model rewrites each caption to your instruction.",
    needs: "vision",
    undoKind: "undo",
  },
  check_caption_rules: {
    type: "check_caption_rules",
    description: "Checks every caption against this folder's caption rules. No model needed.",
    undoKind: "none",
  },
  verify_captions: {
    type: "verify_captions",
    description:
      "A model compares each caption with its picture and reports what does not match. Captions stay as they are.",
    needs: "vision",
    undoKind: "none",
  },
  find_duplicates: {
    type: "find_duplicates",
    description: "Groups pictures that look alike. Nothing is deleted until you decide in Review.",
    undoKind: "none",
  },
  check_quality: {
    type: "check_quality",
    description:
      "Judges each picture and video at the size and frame rate AI-Toolkit will train it at. Files are not changed.",
    undoKind: "none",
  },
  auto_adjust: {
    type: "auto_adjust",
    description:
      "Applies the Auto wand to each picture and video: exposure, contrast, color intensity and casts.",
    undoKind: "originals",
  },
  resize: {
    type: "resize",
    description: "Fits pictures and videos to a megapixel size on a pixel grid.",
    undoKind: "originals",
  },
  trim_video: {
    type: "trim_video",
    description: "Shortens videos that play longer than a length.",
    undoKind: "originals",
  },
  split_video: {
    type: "split_video",
    description: `Cuts each video into MP4 clips in a ${CLIPS_DIR_NAME}/ subfolder. The videos stay as they are.`,
    undoKind: "none",
  },
  watermark: {
    type: "watermark",
    description: "Writes marked copies into watermarked/. The sources stay as they are.",
    undoKind: "none",
  },
  batch_rename: {
    type: "batch_rename",
    description:
      "Gives files sequential names, together with their captions and other related files.",
    undoKind: "irreversible",
  },
  strip_metadata: {
    type: "strip_metadata",
    description:
      "Removes EXIF, XMP, text and workflow metadata, video tags and chapters. The picture is not re-encoded.",
    undoKind: "irreversible",
  },
  backup_captions: {
    type: "backup_captions",
    description: `Copies every caption file into ${CAPTION_BACKUP_DIR_NAME}/, replacing older copies.`,
    undoKind: "none",
  },
  restore_captions: {
    type: "restore_captions",
    description: `Brings captions back from ${CAPTION_BACKUP_DIR_NAME}/. Restore all of them, or single ones on the right.`,
    undoKind: "undo",
  },
  comfy_run: {
    type: "comfy_run",
    description: "Runs a preset on each file, or makes new files from it.",
    needs: "comfy",
    undoKind: "none",
  },
  comfy_showcase: {
    type: "comfy_showcase",
    description:
      "Renders several prompts with a LoRA you trained, or compares its saves on one sheet.",
    needs: "comfy",
    undoKind: "none",
  },
};

export function undoKindNote(kind: JobUndoKind): string {
  switch (kind) {
    case "undo":
      return "Can be undone from Activity";
    case "originals":
      return "Originals are kept";
    case "irreversible":
      return "Cannot be undone";
    case "none":
      return "Captions and media stay as they are";
  }
}

const INVALID_FILENAME_CHARS = /[<>:"/\\|?*]/;
const WATERMARK_EXTENSIONS = [...IMAGE_EDIT_EXTENSIONS, ...VIDEO_EDIT_EXTENSIONS, GIF_EXTENSION];
const EDITABLE_EXTENSIONS = [...IMAGE_EDIT_EXTENSIONS, ...VIDEO_EDIT_EXTENSIONS];
const TRAINER_IMAGE_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp"] as const;

export function hasAnyExtension(name: string, extensions: readonly string[]): boolean {
  const lower = name.toLowerCase();
  return extensions.some((ext) => lower.endsWith(ext));
}

function isAudioOrModel(item: GalleryItem): boolean {
  return (
    item.media_type === "audio" ||
    item.media_type === "model" ||
    hasAnyExtension(item.name, AUDIO_EXTENSIONS)
  );
}

/** Converts a saved `ComfyRunJobSettings` (and its per-preset map) into a flat draft. */
export function comfyDraftFromSaved(
  saved: AutomationSettings["comfy_run"],
  presetName?: string,
  folderItems?: readonly GalleryItem[],
): ComfyRunSheetDraft {
  const preset = presetName ?? saved.preset ?? "";
  const entry = preset ? saved.by_preset?.[preset] : undefined;
  const folderPaths = folderItems ? new Set(folderItems.map((item) => item.path)) : null;
  const startPath =
    entry?.start_path && (!folderPaths || folderPaths.has(entry.start_path))
      ? entry.start_path
      : null;
  const inputs: Record<string, string> = {};
  if (entry?.inputs) {
    for (const [key, value] of Object.entries(entry.inputs)) {
      if (typeof value === "boolean") inputs[key] = value ? "on" : "off";
      else inputs[key] = String(value);
    }
  }
  return {
    preset,
    mode: entry?.mode ?? null,
    prompt_text: entry?.prompt_text ?? "",
    seed: entry?.seed !== null && entry?.seed !== undefined ? String(entry.seed) : "",
    inputs,
    overwrite_candidates: saved.overwrite_candidates ?? false,
    start_path: startPath,
    count: saved.count ?? 1,
    name_prefix: saved.name_prefix ?? "",
    caption_from_prompt: saved.caption_from_prompt ?? false,
  };
}

/** Builds initial per-job drafts from folder preferences, respecting never-remembered defaults. */
export function createInitialJobDrafts(
  rawSettings: AutomationSettings,
  folderItems?: readonly GalleryItem[],
  override?: { jobType: JobType; initialSettings?: unknown },
): OperationDrafts {
  const defaults = emptyAutomationSettings(rawSettings.folder_path ?? "");
  const settings: AutomationSettings = {
    ...defaults,
    ...rawSettings,
    auto_caption: { ...defaults.auto_caption, ...rawSettings.auto_caption },
    set_captions: { ...defaults.set_captions, ...rawSettings.set_captions },
    replace_captions: { ...defaults.replace_captions, ...rawSettings.replace_captions },
    backup_captions: { ...defaults.backup_captions, ...rawSettings.backup_captions },
    verify_captions: { ...defaults.verify_captions, ...rawSettings.verify_captions },
    edit_captions: { ...defaults.edit_captions, ...rawSettings.edit_captions },
    batch_rename: { ...defaults.batch_rename, ...rawSettings.batch_rename },
    find_duplicates: { ...defaults.find_duplicates, ...rawSettings.find_duplicates },
    check_quality: { ...defaults.check_quality, ...rawSettings.check_quality },
    watermark: { ...defaults.watermark, ...rawSettings.watermark },
    resize: { ...defaults.resize, ...rawSettings.resize },
    split_video: { ...defaults.split_video, ...rawSettings.split_video },
    trim_video: { ...defaults.trim_video, ...rawSettings.trim_video },
    comfy_run: { ...defaults.comfy_run, ...rawSettings.comfy_run },
    comfy_showcase: { ...defaults.comfy_showcase, ...rawSettings.comfy_showcase },
  };
  const drafts: OperationDrafts = {
    auto_caption: autoCaptionOperation.toDraft(settings.auto_caption, {}),
    set_captions: setCaptionsOperation.toDraft(settings.set_captions, {}),
    replace_captions: replaceCaptionsOperation.toDraft(settings.replace_captions, {}),
    edit_captions: editCaptionsOperation.toDraft(settings.edit_captions, {}),
    check_caption_rules: checkCaptionRulesOperation.toDraft({}, {}),
    verify_captions: verifyCaptionsOperation.toDraft(settings.verify_captions, {}),
    find_duplicates: { ...settings.find_duplicates },
    check_quality: { ...settings.check_quality },
    auto_adjust: { replace_adjustments: false, reset_adjustments: false },
    resize: {
      ...settings.resize,
      frame_rate: settings.resize.frame_rate ?? null,
      reset_size: false,
    },
    trim_video: trimVideoOperation.toDraft(settings.trim_video, {}),
    split_video: { ...settings.split_video, frame_rate: settings.split_video.frame_rate ?? null },
    watermark: { ...settings.watermark },
    batch_rename: batchRenameOperation.toDraft(settings.batch_rename, {}),
    strip_metadata: {},
    backup_captions: backupCaptionsOperation.toDraft({}, {}),
    restore_captions: restoreCaptionsOperation.toDraft({}, {}),
    comfy_run: comfyDraftFromSaved(settings.comfy_run, undefined, folderItems),
    comfy_showcase: {
      ...settings.comfy_showcase,
      // The form never shows an empty list, so the first item has to be in the draft too.
      items:
        settings.comfy_showcase.items.length > 0
          ? settings.comfy_showcase.items.map((item) => ({
              ...item,
              loras: item.loras.map((lora) => ({ ...lora })),
              inputs: { ...item.inputs },
            }))
          : [createBlankShowcaseItem()],
      subject_loras: [...settings.comfy_showcase.subject_loras],
    },
  };

  if (override?.initialSettings && typeof override.initialSettings === "object") {
    const patch = override.initialSettings as Record<string, unknown>;
    switch (override.jobType) {
      case "auto_caption":
        drafts.auto_caption = autoCaptionOperation.fromRun(
          { ...drafts.auto_caption, ...(patch as Partial<AutoCaptionJobSettings>) },
          {},
        );
        break;
      case "set_captions":
        drafts.set_captions = setCaptionsOperation.fromRun(
          { ...drafts.set_captions, ...(patch as Partial<SetCaptionsRunSettings>) },
          {},
        );
        break;
      case "replace_captions":
        drafts.replace_captions = replaceCaptionsOperation.fromRun(
          { ...drafts.replace_captions, ...(patch as Partial<ReplaceCaptionsRunSettings>) },
          {},
        );
        break;
      case "edit_captions":
        drafts.edit_captions = editCaptionsOperation.fromRun(
          { ...drafts.edit_captions, ...(patch as Partial<EditCaptionsRunSettings>) },
          {},
        );
        break;
      case "verify_captions":
        drafts.verify_captions = verifyCaptionsOperation.fromRun(
          { ...drafts.verify_captions, ...(patch as Partial<VerifyCaptionsJobSettings>) },
          {},
        );
        break;
      case "find_duplicates":
        drafts.find_duplicates = {
          ...drafts.find_duplicates,
          ...(patch as Partial<{ threshold: DuplicateThreshold }>),
        };
        break;
      case "check_quality":
        drafts.check_quality = {
          ...drafts.check_quality,
          ...(patch as Partial<CheckQualityJobSettings>),
        };
        break;
      case "auto_adjust":
        drafts.auto_adjust = {
          ...drafts.auto_adjust,
          ...(patch as Partial<AutoAdjustRunSettings>),
        };
        break;
      case "resize":
        drafts.resize = { ...drafts.resize, ...(patch as Partial<ResizeRunSettings>) };
        break;
      case "trim_video":
        drafts.trim_video = trimVideoOperation.fromRun(
          { ...drafts.trim_video, ...(patch as Partial<TrimVideoRunSettings>) },
          {},
        );
        break;
      case "split_video":
        drafts.split_video = {
          ...drafts.split_video,
          ...(patch as Partial<SplitVideoJobSettings>),
        };
        break;
      case "watermark":
        drafts.watermark = { ...drafts.watermark, ...(patch as Partial<WatermarkJobSettings>) };
        break;
      case "batch_rename":
        drafts.batch_rename = batchRenameOperation.fromRun(
          { ...drafts.batch_rename, ...(patch as Partial<BatchRenameJobSettings>) },
          {},
        );
        break;
      case "comfy_run":
        if ("by_preset" in patch) {
          drafts.comfy_run = comfyDraftFromSaved(
            patch as unknown as AutomationSettings["comfy_run"],
            undefined,
            folderItems,
          );
        } else {
          const flat = patch as Partial<{
            preset: string;
            mode: ComfyRunMode | null;
            prompt_text: string;
            seed: number | null;
            inputs: Record<string, boolean | number | string>;
            overwrite_candidates: boolean;
            start_path: string | null;
            count: number;
            name_prefix: string;
            caption_from_prompt: boolean;
          }>;
          const inputs: Record<string, string> = {};
          if (flat.inputs) {
            for (const [k, v] of Object.entries(flat.inputs)) {
              inputs[k] = typeof v === "boolean" ? (v ? "on" : "off") : String(v);
            }
          }
          drafts.comfy_run = {
            ...drafts.comfy_run,
            preset: flat.preset ?? drafts.comfy_run.preset,
            mode: flat.mode ?? drafts.comfy_run.mode,
            prompt_text: flat.prompt_text ?? drafts.comfy_run.prompt_text,
            seed: flat.seed !== null && flat.seed !== undefined ? String(flat.seed) : "",
            inputs: flat.inputs ? inputs : drafts.comfy_run.inputs,
            overwrite_candidates:
              flat.overwrite_candidates ?? drafts.comfy_run.overwrite_candidates,
            start_path: flat.start_path ?? drafts.comfy_run.start_path,
            count: flat.count ?? drafts.comfy_run.count,
            name_prefix: flat.name_prefix ?? drafts.comfy_run.name_prefix,
            caption_from_prompt: flat.caption_from_prompt ?? drafts.comfy_run.caption_from_prompt,
          };
        }
        break;
      case "comfy_showcase":
        drafts.comfy_showcase = {
          ...drafts.comfy_showcase,
          ...(patch as Partial<ComfyShowcaseJobSettings>),
        };
        break;
      default:
        break;
    }
  }

  return drafts;
}

/* ---------- Per-job validation ---------- */

export interface JobValidationContext {
  folderName: string;
  comfyReady: boolean;
  comfyPreset: ComfyPresetSummary | null;
  comfyEmbedded: boolean;
  comfyGenerating: boolean;
  comfyPresetMissing: boolean;
  watermarkImageReady: boolean;
  editingStep?: boolean;
}

export function validatePrefix(prefix: string): string | null {
  const trimmed = prefix.trim();
  if (!trimmed) return null;
  if (trimmed.length > MAX_COMFY_GENERATE_PREFIX_LENGTH) {
    return `The prefix can be at most ${MAX_COMFY_GENERATE_PREFIX_LENGTH} characters.`;
  }
  if (
    INVALID_FILENAME_CHARS.test(trimmed) ||
    hasControlChars(trimmed) ||
    trimmed.startsWith(".") ||
    trimmed.endsWith(".")
  ) {
    return 'The prefix cannot contain < > : " / \\ | ? * or start/end with a dot.';
  }
  return null;
}

export function createBlankShowcaseItem(): ComfyShowcaseItem {
  return {
    label: "",
    enabled: true,
    prompt_text: "",
    subject_strength: 1,
    loras: [],
    seed: null,
    inputs: {},
    source_path: null,
  };
}

export function validateJobDraft(
  jobType: LegacyOperationId,
  drafts: OperationDrafts,
  ctx: JobValidationContext,
): string | null {
  switch (jobType) {
    case "find_duplicates":
      return null;
    case "check_quality": {
      const v = drafts.check_quality;
      if (
        !Number.isInteger(v.resolution) ||
        v.resolution < MIN_QUALITY_RESOLUTION ||
        v.resolution > MAX_QUALITY_RESOLUTION
      ) {
        return `Image resolution must be ${MIN_QUALITY_RESOLUTION} to ${MAX_QUALITY_RESOLUTION} px.`;
      }
      if (
        !Number.isInteger(v.video_resolution) ||
        v.video_resolution < MIN_QUALITY_RESOLUTION ||
        v.video_resolution > MAX_QUALITY_RESOLUTION
      ) {
        return `Video resolution must be ${MIN_QUALITY_RESOLUTION} to ${MAX_QUALITY_RESOLUTION} px.`;
      }
      if (
        !Number.isFinite(v.min_seconds) ||
        v.min_seconds < 0 ||
        v.min_seconds > MAX_QUALITY_CLIP_SECONDS
      ) {
        return `Shortest clip must be 0 to ${MAX_QUALITY_CLIP_SECONDS} s.`;
      }
      if (
        !Number.isFinite(v.max_seconds) ||
        v.max_seconds <= 0 ||
        v.max_seconds > MAX_QUALITY_CLIP_SECONDS
      ) {
        return `Longest clip must be above 0 and at most ${MAX_QUALITY_CLIP_SECONDS} s.`;
      }
      if (v.min_seconds > v.max_seconds) {
        return "The shortest clip is longer than the longest.";
      }
      return null;
    }
    case "auto_adjust":
      return null;
    case "resize": {
      const v = drafts.resize;
      if (v.reset_size) return null;
      if (
        !Number.isFinite(v.megapixels) ||
        v.megapixels <= 0 ||
        v.megapixels > MAX_RESIZE_MEGAPIXELS
      ) {
        return `Megapixels must be above 0 and at most ${MAX_RESIZE_MEGAPIXELS}.`;
      }
      if (!Number.isInteger(v.multiple) || v.multiple < 1 || v.multiple > MAX_RESIZE_MULTIPLE) {
        return `The pixel multiple must be a whole number from 1 to ${MAX_RESIZE_MULTIPLE}.`;
      }
      return null;
    }
    case "split_video": {
      const v = drafts.split_video;
      if (!ctx.editingStep && ctx.folderName.toLowerCase() === CLIPS_DIR_NAME) {
        return `Cannot split videos inside a ${CLIPS_DIR_NAME} folder.`;
      }
      const active = v.mode === "scenes" ? v.longest_seconds : v.interval_seconds;
      if (
        !Number.isFinite(active) ||
        active < MIN_SPLIT_CLIP_SECONDS ||
        active > MAX_SPLIT_CLIP_SECONDS
      ) {
        return `Clip length must be ${MIN_SPLIT_CLIP_SECONDS} to ${MAX_SPLIT_CLIP_SECONDS} s.`;
      }
      if (
        !Number.isFinite(v.shortest_seconds) ||
        v.shortest_seconds < 0 ||
        v.shortest_seconds > MAX_SPLIT_CLIP_SECONDS
      ) {
        return `Shortest clip must be 0 to ${MAX_SPLIT_CLIP_SECONDS} s.`;
      }
      if (v.shortest_seconds > active) {
        return "The shortest clip is longer than the clip length.";
      }
      return null;
    }
    case "watermark": {
      const v = drafts.watermark;
      if (!ctx.editingStep && ctx.folderName === "watermarked") {
        return "Cannot watermark inside a watermarked folder.";
      }
      if (!v.text_enabled && !v.image_enabled) return "Turn on the text or the image.";
      if (v.text_enabled) {
        if (!v.text.trim()) return "Enter the watermark text.";
        if (hasControlChars(v.text)) return "Watermark text cannot contain control characters.";
      }
      if (v.image_enabled && !ctx.watermarkImageReady) {
        return "Choose a PNG for the watermark.";
      }
      return null;
    }
    case "strip_metadata":
      return null;
    case "comfy_run": {
      const v = drafts.comfy_run;
      if (!ctx.editingStep && ctx.folderName.toLowerCase() === STAGING_DIR_NAME) {
        return `Cannot run ComfyUI inside a ${STAGING_DIR_NAME} folder.`;
      }
      if (!ctx.editingStep && !ctx.comfyReady) return "ComfyUI is not reachable.";
      if (ctx.comfyPresetMissing) return "Choose an available preset.";
      if (!ctx.comfyEmbedded && !v.preset) return "Choose a preset.";
      if (v.seed.trim() && !/^\d+$/.test(v.seed.trim())) {
        return "Seed must be a whole number of 0 or more.";
      }
      if (ctx.comfyPreset) {
        for (const input of ctx.comfyPreset.inputs) {
          const raw = (v.inputs[input.name] ?? "").trim();
          if (!raw) continue;
          if (input.kind === "integer" && !/^-?\d+$/.test(raw)) {
            return `${input.name} must be a whole number.`;
          }
          if (input.kind === "number" && !Number.isFinite(Number(raw))) {
            return `${input.name} must be a number.`;
          }
        }
      }
      if (ctx.comfyGenerating) {
        if (
          v.prompt_text.includes(COMFY_CAPTION_TOKEN) &&
          ctx.comfyPreset?.accepts_prompt !== false
        ) {
          return `${COMFY_CAPTION_TOKEN} works only when editing files. Remove it from the prompt.`;
        }
        if (!Number.isInteger(v.count) || v.count < 1 || v.count > MAX_COMFY_GENERATE_COUNT) {
          return `Generations must be 1 to ${MAX_COMFY_GENERATE_COUNT}.`;
        }
        const prefixError = validatePrefix(v.name_prefix);
        if (prefixError) return prefixError;
      }
      return null;
    }
    case "comfy_showcase": {
      const v = drafts.comfy_showcase;
      if (!ctx.editingStep && ctx.folderName.toLowerCase() === STAGING_DIR_NAME) {
        return `Cannot run LoRA showcase inside a ${STAGING_DIR_NAME} folder.`;
      }
      if (!ctx.editingStep && !ctx.comfyReady) return "ComfyUI is not reachable.";
      if (ctx.comfyPresetMissing) return "Choose an available preset.";
      if (!v.preset) return "Choose a preset.";
      if (v.subject_loras.length === 0) return "Choose at least one LoRA.";
      const enabledCount = v.items.filter((item) => item.enabled).length;
      if (enabledCount === 0) return "Turn on at least one item.";
      const total = enabledCount * v.subject_loras.length;
      if (total > 200) return "At most 200 generations per showcase run.";
      if (v.make_sheet && total > 64) return "A showcase sheet can hold at most 64 cells.";
      const prefixError = validatePrefix(v.name_prefix);
      if (prefixError) return prefixError;
      return null;
    }
  }
}

/* ---------- Per-file outcome plans (Strip + Legend + Active sample subset) ---------- */

interface PlanEntry {
  key: string;
  tone: LegendTone;
  label: string;
  acts?: boolean;
  /** Left out of the legend while no file is in it. */
  rare?: boolean;
}

const AUDIO: PlanEntry = { key: "audio", tone: "dim", label: "Skip, audio", rare: true };
const UNSUPPORTED: PlanEntry = {
  key: "unsupported",
  tone: "dim",
  label: "Skip, format not supported",
  rare: true,
};

/** Sorts each file into one of `entries`; audio, which no job takes, is set apart beforehand. */
function buildPlan(
  items: readonly GalleryItem[],
  outcomes: readonly PlanEntry[],
  classify: (item: GalleryItem) => string,
): JobOutcomePlan {
  const entries = [...outcomes, AUDIO];
  const byKey = new Map(entries.map((entry) => [entry.key, entry]));
  const counts = new Map<string, number>(entries.map((entry) => [entry.key, 0]));
  const keys: string[] = [];
  const activeItems: GalleryItem[] = [];
  for (const item of items) {
    const key = isAudioOrModel(item) ? AUDIO.key : classify(item);
    keys.push(key);
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (byKey.get(key)?.acts) activeItems.push(item);
  }
  return {
    tick: (item, index) => {
      const entry = byKey.get(keys[index]) ?? entries[entries.length - 1];
      return makeOutcomeTick(item, entry.tone, entry.label, Boolean(entry.acts));
    },
    legend: legendOf(entries, Object.fromEntries(counts)),
    actionCount: activeItems.length,
    makes: 0,
    activeItems,
  };
}

function legendOf(
  entries: readonly PlanEntry[],
  counts: Readonly<Record<string, number>>,
): OutcomeLegendEntry[] {
  return entries
    .map(({ key, tone, label, rare }) => ({ key, tone, label, rare, count: counts[key] ?? 0 }))
    .filter(({ rare, count }) => count > 0 || !rare)
    .map(({ rare: _rare, ...entry }) => entry);
}

export function planFindDuplicates(items: readonly GalleryItem[]): JobOutcomePlan {
  return buildPlan(
    items,
    [{ key: "write", tone: "run", label: "Compare", acts: true }],
    () => "write",
  );
}

export function planCheckQuality(
  items: readonly GalleryItem[],
  draft: CheckQualityJobSettings,
): JobOutcomePlan {
  return buildPlan(
    items,
    [
      { key: "write", tone: "run", label: "Large enough", acts: true },
      { key: "small", tone: "attn", label: "Below the training size", acts: true },
      { key: "length", tone: "attn", label: "Clip too short or too long", acts: true },
    ],
    (item) => {
      const isVideo = item.media_type === "video";
      if (!isVideo && !hasAnyExtension(item.name, TRAINER_IMAGE_EXTENSIONS)) return "small";
      if (item.width && item.height) {
        const target = isVideo ? draft.video_resolution : draft.resolution;
        if (item.width * item.height < target * target * 0.92) return "small";
      }
      if (
        isVideo &&
        item.duration !== null &&
        item.duration !== undefined &&
        (item.duration < draft.min_seconds || item.duration > draft.max_seconds)
      ) {
        return "length";
      }
      return "write";
    },
  );
}

export function planAutoAdjust(
  items: readonly GalleryItem[],
  draft: AutoAdjustRunSettings,
): JobOutcomePlan {
  return buildPlan(
    items,
    [
      {
        key: "write",
        tone: "run",
        label: draft.reset_adjustments ? "Reset" : "Adjust",
        acts: true,
      },
      { key: "keep", tone: "dim", label: "Nothing to reset", rare: true },
      UNSUPPORTED,
    ],
    (item) => {
      if (!hasAnyExtension(item.name, EDITABLE_EXTENSIONS)) return UNSUPPORTED.key;
      if (draft.reset_adjustments && !item.has_backup) return "keep";
      return "write";
    },
  );
}

/** What each edited file is resized from, by path. */
export type ResizeSources = Readonly<Record<string, ResizeSource>>;

/** The frame a resize starts from: an edited file's cropped original, else the file as listed. */
export function resizeFrame(item: GalleryItem, sources: ResizeSources | undefined): FitSize | null {
  const { width, height } = sources?.[item.path] ?? item;
  return width && height ? { width, height } : null;
}

function sameFit(a: SizeFit, b: SizeFit): boolean {
  return a.megapixels === b.megapixels && a.multiple === b.multiple && a.mode === b.mode;
}

/** Port of `_with_fit` in backend/automation/resize.py; "keep" is its AlreadyResizedError. */
function resizeOutcome(
  frame: FitSize,
  fit: SizeFit,
  source: ResizeSource | undefined,
  even: boolean,
): "shrink" | "grow" | "grid" | "keep" | "small" {
  const stored = source?.fit;
  if (stored && sameFit(stored, fit)) return "keep";

  const scale = fitScale(frame, fit);
  const scaled = source && source.scale !== 1;
  // A second pass the other way must not put what the first pass scaled back to full size.
  if (scale === 1 && (scaled || (stored && fitScale(frame, stored) !== 1))) return "keep";

  const target = fittedSize(frame, fit, even);
  if (!target) return "small";
  if (target.width === frame.width && target.height === frame.height && !stored && !scaled) {
    return "keep";
  }
  if (scale === 1) return "grid";
  return scale > 1 ? "grow" : "shrink";
}

export function planResize(
  items: readonly GalleryItem[],
  draft: ResizeRunSettings,
  sources?: ResizeSources,
): JobOutcomePlan {
  let unknownCount = 0;
  const fit = {
    megapixels: draft.megapixels,
    multiple: draft.multiple,
    mode: draft.mode,
  };
  const validFit =
    Number.isFinite(fit.megapixels) &&
    fit.megapixels > 0 &&
    Number.isInteger(fit.multiple) &&
    fit.multiple >= 1;

  const plan = buildPlan(
    items,
    draft.reset_size
      ? [
          { key: "shrink", tone: "run", label: "Reset to original", acts: true },
          { key: "keep", tone: "dim", label: "Not resized" },
          UNSUPPORTED,
        ]
      : [
          { key: "shrink", tone: "run", label: "Shrink", acts: true },
          { key: "grow", tone: "attn", label: "Enlarge", acts: true },
          { key: "grid", tone: "dim", label: "Only trim to the grid", acts: true },
          { key: "fits", tone: "dim", label: "Already fits" },
          UNSUPPORTED,
        ],
    (item) => {
      const isVideo = hasAnyExtension(item.name, VIDEO_EDIT_EXTENSIONS);
      if (!isVideo && !hasAnyExtension(item.name, IMAGE_EDIT_EXTENSIONS)) return UNSUPPORTED.key;
      const source = sources?.[item.path];
      const unknown = item.has_backup && !sources;
      if (draft.reset_size) {
        const resized = source && (source.scale !== 1 || Boolean(source.fit));
        return resized || unknown ? "shrink" : "keep";
      }
      const frame = resizeFrame(item, sources);
      if (!validFit || !frame) return UNSUPPORTED.key;
      if (unknown) unknownCount += 1;
      const outcome = resizeOutcome(frame, fit, source, isVideo);
      if (outcome === "small") return "fits";
      if (outcome !== "keep") return outcome;
      const retimed =
        isVideo && draft.frame_rate && draft.frame_rate !== (source?.frame_rate ?? null);
      return retimed ? "grid" : "fits";
    },
  );
  return {
    ...plan,
    // Until the server answers, an edited file counts by its listed size, not its original's.
    note: unknownCount > 0 ? "Edited files may differ." : undefined,
  };
}

export function planSplitVideo(items: readonly GalleryItem[]): JobOutcomePlan {
  return buildPlan(
    items,
    [
      { key: "write", tone: "run", label: "Split", acts: true },
      { key: "skip", tone: "dim", label: "Not a video" },
    ],
    (item) => (hasAnyExtension(item.name, VIDEO_EXTENSIONS) ? "write" : "skip"),
  );
}

export function planWatermark(items: readonly GalleryItem[]): JobOutcomePlan {
  return buildPlan(
    items,
    [{ key: "write", tone: "run", label: "Mark a copy", acts: true }, UNSUPPORTED],
    (item) => (hasAnyExtension(item.name, WATERMARK_EXTENSIONS) ? "write" : UNSUPPORTED.key),
  );
}

export function planStripMetadata(items: readonly GalleryItem[]): JobOutcomePlan {
  return buildPlan(
    items,
    [
      { key: "write", tone: "run", label: "Strip", acts: true },
      { key: "skip", tone: "dim", label: "Nothing to strip" },
    ],
    (item) => (hasAnyExtension(item.name, EDITABLE_EXTENSIONS) ? "write" : "skip"),
  );
}

/** Whether an editing preset can load the file; ComfyUI would only fail on any other. */
export function comfyPresetLoads(preset: ComfyPresetSummary | null, item: GalleryItem): boolean {
  if (item.media_type === "gif") return true;
  return item.media_type === (preset?.source_kind ?? "image");
}

export function planComfyRun(
  items: readonly GalleryItem[],
  draft: ComfyRunSheetDraft,
  preset: ComfyPresetSummary | null,
  generating: boolean,
): JobOutcomePlan {
  if (generating) {
    const count = Number.isInteger(draft.count) && draft.count > 0 ? draft.count : 0;
    return {
      generates: true,
      tick: (item) => makeOutcomeTick(item, "dim", "Not used by this run", false),
      legend: [],
      actionCount: count,
      makes: count,
      activeItems: [],
    };
  }
  return buildPlan(
    items,
    [
      { key: "write", tone: "run", label: `Process into ${STAGING_DIR_NAME}/`, acts: true },
      { key: "keep", tone: "dim", label: "Candidate already waiting" },
      { key: "skip", tone: "dim", label: "Skip, the preset cannot load it" },
    ],
    (item) => {
      if (!comfyPresetLoads(preset, item)) return "skip";
      if (item.has_candidate && !draft.overwrite_candidates) return "keep";
      return "write";
    },
  );
}

export function planComfyShowcase(draft: ComfyShowcaseJobSettings): JobOutcomePlan {
  const enabled = draft.items.filter((item) => item.enabled).length;
  const makes = draft.subject_loras.length * enabled;
  return {
    generates: true,
    tick: (item) => makeOutcomeTick(item, "dim", "Not used by this job", false),
    legend: [],
    actionCount: makes,
    makes,
    activeItems: [],
  };
}

/** What the server and ComfyUI add to a legacy plan; each job reads only its own. */
export interface JobPlanSources {
  resize?: ResizePreviewResponse;
  comfyPreset?: ComfyPresetSummary | null;
  comfyGenerates?: boolean;
}

/** What a legacy (client-planned) job does to each file, with the settings in `drafts`. */
export function planJob(
  jobType: LegacyOperationId,
  items: readonly GalleryItem[],
  drafts: OperationDrafts,
  { resize, ...comfy }: JobPlanSources,
): JobOutcomePlan {
  switch (jobType) {
    case "find_duplicates":
      return planFindDuplicates(items);
    case "check_quality":
      return planCheckQuality(items, drafts.check_quality);
    case "auto_adjust":
      return planAutoAdjust(items, drafts.auto_adjust);
    case "resize":
      return planResize(items, drafts.resize, resize?.sources);
    case "split_video":
      return planSplitVideo(items);
    case "watermark":
      return planWatermark(items);
    case "strip_metadata":
      return planStripMetadata(items);
    case "comfy_run":
      return planComfyRun(
        items,
        drafts.comfy_run,
        comfy.comfyPreset ?? null,
        comfy.comfyGenerates ?? false,
      );
    case "comfy_showcase":
      return planComfyShowcase(drafts.comfy_showcase);
  }
}
