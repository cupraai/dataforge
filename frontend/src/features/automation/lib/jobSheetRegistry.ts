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
  MIN_TRIM_LENGTH_SECONDS,
  MAX_TRIM_LENGTH_SECONDS,
  STAGING_DIR_NAME,
  VIDEO_EDIT_EXTENSIONS,
  VIDEO_EXTENSIONS,
} from "@/shared/constants";
import {
  emptyAutomationSettings,
  type AutomationSettings,
} from "@/features/automation/preferences/automationPreferences";
import { fitScale, fittedSize, type FitSize } from "@/shared/lib/sizeFit";
import { formatCount } from "@/shared/lib/format";
import { DESCRIPTION_KEY } from "@/shared/lib/ideogramCaption";
import { optionalThumbnailUrl } from "@/features/gallery/api/media";
import { mediaCacheKey } from "@/features/gallery/lib/thumbnail";
import type { StripTick } from "@/shared/ui/Strip";
import type {
  AutoAdjustRunSettings,
  AutoCaptionJobSettings,
  AutoCaptionPreviewResponse,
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
  ReplaceCaptionsPreviewResponse,
  ReplaceCaptionsRunSettings,
  ResizePreviewResponse,
  ResizeRunSettings,
  ResizeSource,
  RestoreCaptionsPreviewResponse,
  SetCaptionsRunSettings,
  SizeFit,
  SplitVideoJobSettings,
  TrimVideoRunSettings,
  VerifyCaptionsJobSettings,
  WatermarkJobSettings,
} from "@/shared/types";

export type JobUndoKind = "undo" | "originals" | "none" | "irreversible";
export type JobServiceNeed = "vision" | "comfy";
export type LegendTone = "run" | "attn" | "dim" | "bad";

export interface JobSheetMeta {
  type: JobType;
  description: string;
  needs?: JobServiceNeed;
  undoKind: JobUndoKind;
}

export interface OutcomeLegendEntry {
  key: string;
  tone: LegendTone;
  label: string;
  count: number;
}

export interface JobOutcomePlan {
  tick: (item: GalleryItem, index: number) => StripTick;
  legend: OutcomeLegendEntry[];
  /** Number of files acted on (or generated when `makes > 0`). */
  actionCount: number;
  /** The job makes new files instead of reading the scope. */
  generates?: boolean;
  /** How many of them. */
  makes: number;
  /** What the start button says, where "Run on N files" would be wrong. */
  verb?: string;
  /** Subset of `items` that will be acted on, used for live samples. */
  activeItems: GalleryItem[];
  loading?: boolean;
  note?: string;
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

export interface ComfyRunSheetDraft {
  preset: string;
  mode: ComfyRunMode | null;
  prompt_text: string;
  seed: string;
  inputs: Record<string, string>;
  overwrite_candidates: boolean;
  start_path: string | null;
  count: number;
  name_prefix: string;
  caption_from_prompt: boolean;
}

export interface JobDraftMap {
  auto_caption: AutoCaptionJobSettings;
  set_captions: SetCaptionsRunSettings;
  replace_captions: ReplaceCaptionsRunSettings;
  edit_captions: EditCaptionsRunSettings;
  check_caption_rules: Record<string, never>;
  verify_captions: VerifyCaptionsJobSettings;
  find_duplicates: { threshold: DuplicateThreshold };
  check_quality: CheckQualityJobSettings;
  auto_adjust: AutoAdjustRunSettings;
  resize: ResizeRunSettings;
  trim_video: TrimVideoRunSettings;
  split_video: SplitVideoJobSettings;
  watermark: WatermarkJobSettings;
  batch_rename: BatchRenameJobSettings;
  strip_metadata: Record<string, never>;
  backup_captions: Record<string, never>;
  restore_captions: Record<string, never>;
  comfy_run: ComfyRunSheetDraft;
  comfy_showcase: ComfyShowcaseJobSettings;
}

const INVALID_FILENAME_CHARS = /[<>:"/\\|?*]/;

function hasControlChars(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

function ideogramDescriptionText(text: string): string | null {
  if (!text.trimStart().startsWith("{")) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (!(DESCRIPTION_KEY in record)) return null;
    return typeof record[DESCRIPTION_KEY] === "string" ? record[DESCRIPTION_KEY].trim() : "";
  } catch {
    return null;
  }
}
const WATERMARK_EXTENSIONS = [...IMAGE_EDIT_EXTENSIONS, ...VIDEO_EDIT_EXTENSIONS, GIF_EXTENSION];
const EDITABLE_EXTENSIONS = [...IMAGE_EDIT_EXTENSIONS, ...VIDEO_EDIT_EXTENSIONS];
const TRAINER_IMAGE_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp"] as const;

export function hasAnyExtension(name: string, extensions: readonly string[]): boolean {
  const lower = name.toLowerCase();
  return extensions.some((ext) => lower.endsWith(ext));
}

function fileStem(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot).toLowerCase() : name.toLowerCase();
}

function fileSuffix(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot).toLowerCase() : "";
}

function isAudioOrModel(item: GalleryItem): boolean {
  return (
    item.media_type === "audio" ||
    item.media_type === "model" ||
    hasAnyExtension(item.name, AUDIO_EXTENSIONS)
  );
}

function itemThumbnail(item: GalleryItem): string | undefined {
  if (item.media_type === "audio" || item.media_type === "model") return undefined;
  return optionalThumbnailUrl(item.path, 160, mediaCacheKey(item.modified_at, item.size));
}

function makeTick(item: GalleryItem, tone: LegendTone, detail: string, active: boolean): StripTick {
  return {
    height: active ? 0.95 : 0.35,
    tone,
    name: item.name,
    detail,
    thumbnailUrl: itemThumbnail(item),
  };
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
): JobDraftMap {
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
  const drafts: JobDraftMap = {
    auto_caption: { ...settings.auto_caption },
    set_captions: { ...settings.set_captions, overwrite: false },
    replace_captions: { ...settings.replace_captions, backup: true },
    edit_captions: { ...settings.edit_captions, backup: true },
    check_caption_rules: {},
    verify_captions: { ...settings.verify_captions },
    find_duplicates: { ...settings.find_duplicates },
    check_quality: { ...settings.check_quality },
    auto_adjust: { replace_adjustments: false, reset_adjustments: false },
    resize: {
      ...settings.resize,
      frame_rate: settings.resize.frame_rate ?? null,
      reset_size: false,
    },
    trim_video: { ...settings.trim_video, reset_trim: false },
    split_video: { ...settings.split_video, frame_rate: settings.split_video.frame_rate ?? null },
    watermark: { ...settings.watermark },
    batch_rename: { ...settings.batch_rename },
    strip_metadata: {},
    backup_captions: {},
    restore_captions: {},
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
        drafts.auto_caption = {
          ...drafts.auto_caption,
          ...(patch as Partial<AutoCaptionJobSettings>),
        };
        break;
      case "set_captions":
        drafts.set_captions = {
          ...drafts.set_captions,
          ...(patch as Partial<SetCaptionsRunSettings>),
        };
        break;
      case "replace_captions":
        drafts.replace_captions = {
          ...drafts.replace_captions,
          ...(patch as Partial<ReplaceCaptionsRunSettings>),
        };
        break;
      case "edit_captions":
        drafts.edit_captions = {
          ...drafts.edit_captions,
          ...(patch as Partial<EditCaptionsRunSettings>),
        };
        break;
      case "verify_captions":
        drafts.verify_captions = {
          ...drafts.verify_captions,
          ...(patch as Partial<VerifyCaptionsJobSettings>),
        };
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
        drafts.trim_video = { ...drafts.trim_video, ...(patch as Partial<TrimVideoRunSettings>) };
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
        drafts.batch_rename = {
          ...drafts.batch_rename,
          ...(patch as Partial<BatchRenameJobSettings>),
        };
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

/** Sorts media the exact way `backend/automation/rename_media.py` sequences them. */
export function renamePreviewOrder(items: readonly GalleryItem[]): GalleryItem[] {
  return items
    .filter((item) => !isAudioOrModel(item))
    .slice()
    .sort((a, b) => {
      const timeA = a.modified_at ? Date.parse(a.modified_at) : 0;
      const timeB = b.modified_at ? Date.parse(b.modified_at) : 0;
      if (timeA !== timeB) return timeA - timeB;
      return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    });
}

export function formatRenameTarget(
  stem: string,
  startNumber: number,
  index: number,
  total: number,
  originalName: string,
): string {
  const safeStem = stem.trim() || "mountain";
  const lastNumber = Math.max(startNumber + Math.max(total - 1, 0), startNumber);
  const digits = Math.max(3, String(lastNumber).length);
  const num = String(startNumber + index).padStart(digits, "0");
  return `${safeStem}_${num}${fileSuffix(originalName)}`;
}

/* ---------- Per-job validation ---------- */

export interface JobValidationContext {
  folderName: string;
  syspromptReady: boolean;
  rulesReady: boolean;
  hasCaptionBackup: boolean;
  visionReady: boolean;
  visionUnreachable: boolean;
  comfyReady: boolean;
  comfyPreset: ComfyPresetSummary | null;
  comfyEmbedded: boolean;
  comfyGenerating: boolean;
  comfyPresetMissing: boolean;
  watermarkImageReady: boolean;
  replacePreviewError?: string | null;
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
  jobType: JobType,
  drafts: JobDraftMap,
  ctx: JobValidationContext,
): string | null {
  switch (jobType) {
    case "auto_caption": {
      if (!ctx.editingStep) {
        if (!ctx.syspromptReady) return "Add a system prompt in Instructions first.";
        if (ctx.visionUnreachable) return "Vision server is not reachable.";
        if (!ctx.visionReady) return "Checking the vision server...";
      }
      return null;
    }
    case "set_captions": {
      const v = drafts.set_captions;
      return !v.caption.trim() && !v.overwrite ? "Enter the caption text." : null;
    }
    case "replace_captions": {
      const v = drafts.replace_captions;
      if (v.mode === "replace") {
        if (!v.search) return "Enter something to search for.";
      } else if (!v.replacement.trim()) {
        return "Enter the text to add.";
      }
      if (ctx.replacePreviewError) return ctx.replacePreviewError;
      return null;
    }
    case "edit_captions": {
      const v = drafts.edit_captions;
      if (!v.instruction.trim()) return "Enter an instruction.";
      if (!ctx.editingStep) {
        if (ctx.visionUnreachable) return "Vision server is not reachable.";
        if (!ctx.visionReady) return "Checking the vision server...";
      }
      return null;
    }
    case "check_caption_rules":
      if (!ctx.editingStep && !ctx.rulesReady) return "Add caption rules in Instructions first.";
      return null;
    case "verify_captions":
      if (!ctx.editingStep) {
        if (ctx.visionUnreachable) return "Vision server is not reachable.";
        if (!ctx.visionReady) return "Checking the vision server...";
      }
      return null;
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
    case "trim_video": {
      const v = drafts.trim_video;
      if (v.reset_trim) return null;
      if (
        !Number.isFinite(v.max_seconds) ||
        v.max_seconds < MIN_TRIM_LENGTH_SECONDS ||
        v.max_seconds > MAX_TRIM_LENGTH_SECONDS
      ) {
        return `Longest length must be ${MIN_TRIM_LENGTH_SECONDS} to ${MAX_TRIM_LENGTH_SECONDS} s.`;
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
    case "batch_rename": {
      const v = drafts.batch_rename;
      const stem = v.stem.trim();
      if (!stem) return "Enter a name stem.";
      if (
        stem === "." ||
        stem === ".." ||
        INVALID_FILENAME_CHARS.test(stem) ||
        hasControlChars(stem)
      ) {
        return 'A name cannot contain < > : " / \\ | ? *';
      }
      if (!Number.isInteger(v.start_number) || v.start_number < 0) {
        return "Start number must be 0 or higher.";
      }
      return null;
    }
    case "strip_metadata":
      return null;
    case "backup_captions":
      return null;
    case "restore_captions":
      if (!ctx.editingStep && !ctx.hasCaptionBackup) return "No caption backup in this folder.";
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
      return makeTick(item, entry.tone, entry.label, Boolean(entry.acts));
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

const audioCount = (items: readonly GalleryItem[]) => items.filter(isAudioOrModel).length;

export function planAutoCaption(
  items: readonly GalleryItem[],
  preview: AutoCaptionPreviewResponse | undefined,
  captionFormat: AutoCaptionJobSettings["caption_format"],
): JobOutcomePlan {
  const entries: PlanEntry[] = [
    { key: "from_scratch", tone: "run", label: "Write a caption", acts: true },
    { key: "draft", tone: "attn", label: "Expand a short draft", acts: true },
    {
      key: "keep",
      tone: "dim",
      label: captionFormat === "ideogram" ? "Keep, complete" : "Keep, long enough",
    },
    UNSUPPORTED,
  ];
  if (preview && Object.keys(preview.outcomes).length > 0) {
    const plan = buildPlan(items, entries, (item) => {
      const outcome = preview.outcomes[item.path];
      if (outcome === "from_scratch" || outcome === "draft") return outcome;
      return outcome === "long_enough" || outcome === "complete" ? "keep" : UNSUPPORTED.key;
    });
    return {
      ...plan,
      // The server counts files that share a caption once.
      legend: legendOf([...entries, AUDIO], {
        from_scratch: preview.from_scratch,
        draft: preview.drafts,
        keep: preview.long_enough + preview.complete,
        [UNSUPPORTED.key]: preview.videos + preview.unreadable,
        [AUDIO.key]: audioCount(items),
      }),
      actionCount: preview.from_scratch + preview.drafts,
    };
  }

  // Until the server has answered.
  const plan = buildPlan(items, entries, (item) => {
    if (captionFormat === "ideogram" && item.media_type === "video") return UNSUPPORTED.key;
    if (item.caption_status === "unreadable") return UNSUPPORTED.key;
    return item.has_description ? "keep" : "from_scratch";
  });
  return { ...plan, loading: true };
}

export function planSetCaptions(
  items: readonly GalleryItem[],
  draft: SetCaptionsRunSettings,
): JobOutcomePlan {
  const seenStems = new Set<string>();
  const uniqueActionStems = new Set<string>();
  // An empty text over existing captions takes them away.
  const clearing = !draft.caption.trim() && Boolean(draft.overwrite);

  const classify = (item: GalleryItem): string => {
    if (item.caption_status === "unreadable") return draft.overwrite ? "over" : "keep";
    const text = item.description ?? "";
    const ideogramText = ideogramDescriptionText(text);
    const effective = ideogramText !== null ? ideogramText : text.trim();
    if (!effective) return clearing ? "keep" : "write";
    return draft.overwrite ? "over" : "keep";
  };

  for (const item of items) {
    if (isAudioOrModel(item)) continue;
    const stem = fileStem(item.name);
    if (seenStems.has(stem)) continue;
    seenStems.add(stem);
    const kind = classify(item);
    if (kind === "write" || kind === "over") uniqueActionStems.add(stem);
  }

  const plan = buildPlan(
    items,
    clearing
      ? [
          { key: "over", tone: "attn", label: "Clear the caption", acts: true },
          { key: "keep", tone: "dim", label: "Has no caption" },
        ]
      : [
          { key: "write", tone: "run", label: "Write", acts: true },
          { key: "over", tone: "attn", label: "Overwrite", acts: true },
          { key: "keep", tone: "dim", label: "Keep the existing caption" },
        ],
    classify,
  );
  const count = uniqueActionStems.size;
  return {
    ...plan,
    actionCount: count,
    ...(clearing && {
      verb: `Clear ${formatCount(count)} ${count === 1 ? "caption" : "captions"}`,
    }),
  };
}

export function planReplaceCaptions(
  items: readonly GalleryItem[],
  preview: ReplaceCaptionsPreviewResponse | undefined,
  loading: boolean,
): JobOutcomePlan {
  const matchedSet = new Set(preview?.matched_paths ?? []);
  const entries: PlanEntry[] = [
    { key: "write", tone: "run", label: "Caption changes", acts: true },
    { key: "keep", tone: "dim", label: "No match" },
  ];
  const plan = buildPlan(items, entries, (item) => (matchedSet.has(item.path) ? "write" : "keep"));
  const audio = audioCount(items);
  const found = preview && !preview.error ? preview : { matched: 0, total: items.length - audio };
  return {
    ...plan,
    legend: legendOf([...entries, AUDIO], {
      write: found.matched,
      keep: Math.max(0, found.total - found.matched),
      [AUDIO.key]: audio,
    }),
    actionCount: found.matched,
    loading,
  };
}

/** For the jobs that read the caption a file already has. */
function planCaptioned(
  items: readonly GalleryItem[],
  verb: "Rewrite" | "Check" | "Verify",
): JobOutcomePlan {
  return buildPlan(
    items,
    [
      { key: "write", tone: "run", label: verb, acts: true },
      { key: "keep", tone: "dim", label: "Skip, no caption" },
    ],
    (item) => (item.has_description && item.caption_status !== "unreadable" ? "write" : "keep"),
  );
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

export function planTrimVideo(
  items: readonly GalleryItem[],
  draft: TrimVideoRunSettings,
): JobOutcomePlan {
  return buildPlan(
    items,
    draft.reset_trim
      ? [
          { key: "write", tone: "run", label: "Clear trim", acts: true },
          { key: "keep", tone: "dim", label: "Not trimmed" },
          { key: "skip", tone: "dim", label: "Not a video" },
        ]
      : [
          { key: "write", tone: "run", label: "Shorten", acts: true },
          { key: "keep", tone: "dim", label: "Short enough" },
          { key: "skip", tone: "dim", label: "Not a video" },
        ],
    (item) => {
      if (!hasAnyExtension(item.name, VIDEO_EDIT_EXTENSIONS)) return "skip";
      if (draft.reset_trim) return item.has_backup ? "write" : "keep";
      return (item.duration ?? 0) > draft.max_seconds ? "write" : "keep";
    },
  );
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

export function planBatchRename(items: readonly GalleryItem[]): JobOutcomePlan {
  return buildPlan(
    items,
    [{ key: "write", tone: "run", label: "Rename", acts: true }],
    () => "write",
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

export function planBackupCaptions(items: readonly GalleryItem[]): JobOutcomePlan {
  return buildPlan(
    items,
    [
      { key: "write", tone: "run", label: "Copy", acts: true },
      { key: "skip", tone: "dim", label: "Skip, no caption" },
    ],
    (item) => (item.has_caption_file ? "write" : "skip"),
  );
}

export function planRestoreCaptions(
  items: readonly GalleryItem[],
  preview: RestoreCaptionsPreviewResponse | undefined,
  loading: boolean,
): JobOutcomePlan {
  const differingPaths = new Set(preview?.samples.map((sample) => sample.path) ?? []);
  const unchangedPaths = new Set(preview?.unchanged_paths ?? []);
  const entries: PlanEntry[] = [
    { key: "write", tone: "run", label: "Restore", acts: true },
    { key: "keep", tone: "dim", label: "Same as the backup" },
    { key: "skip", tone: "dim", label: "Not in the backup" },
  ];
  const plan = buildPlan(items, entries, (item) => {
    if (differingPaths.has(item.path)) return "write";
    return unchangedPaths.has(item.path) ? "keep" : "skip";
  });
  if (!preview) return { ...plan, loading };
  const restoreCount = preview.changed + preview.missing;
  const audio = audioCount(items);
  return {
    ...plan,
    legend: legendOf([...entries, AUDIO], {
      write: restoreCount,
      keep: preview.unchanged,
      skip: Math.max(0, items.length - audio - restoreCount - preview.unchanged),
      [AUDIO.key]: audio,
    }),
    note:
      preview.orphaned > 0
        ? `${preview.orphaned} ${preview.orphaned === 1 ? "backup has" : "backups have"} no media and will be skipped.`
        : undefined,
    actionCount: restoreCount,
    loading,
  };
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
      tick: (item) => makeTick(item, "dim", "Not used by this run", false),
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
    tick: (item) => makeTick(item, "dim", "Not used by this job", false),
    legend: [],
    actionCount: makes,
    makes,
    activeItems: [],
  };
}

/** What the server and ComfyUI add to a plan; each job reads only its own. */
export interface JobPlanSources {
  autoCaption?: AutoCaptionPreviewResponse;
  replace?: ReplaceCaptionsPreviewResponse;
  restore?: RestoreCaptionsPreviewResponse;
  resize?: ResizePreviewResponse;
  loading?: boolean;
  comfyPreset?: ComfyPresetSummary | null;
  comfyGenerates?: boolean;
}

/** What a job does to each file, with the settings in `drafts`. */
export function planJob(
  jobType: JobType,
  items: readonly GalleryItem[],
  drafts: JobDraftMap,
  { autoCaption, replace, restore, resize, loading = false, ...comfy }: JobPlanSources,
): JobOutcomePlan {
  switch (jobType) {
    case "auto_caption":
      return planAutoCaption(items, autoCaption, drafts.auto_caption.caption_format);
    case "set_captions":
      return planSetCaptions(items, drafts.set_captions);
    case "replace_captions":
      return planReplaceCaptions(items, replace, loading);
    case "edit_captions":
      return planCaptioned(items, "Rewrite");
    case "check_caption_rules":
      return planCaptioned(items, "Check");
    case "verify_captions":
      return planCaptioned(items, "Verify");
    case "find_duplicates":
      return planFindDuplicates(items);
    case "check_quality":
      return planCheckQuality(items, drafts.check_quality);
    case "auto_adjust":
      return planAutoAdjust(items, drafts.auto_adjust);
    case "resize":
      return planResize(items, drafts.resize, resize?.sources);
    case "trim_video":
      return planTrimVideo(items, drafts.trim_video);
    case "split_video":
      return planSplitVideo(items);
    case "watermark":
      return planWatermark(items);
    case "batch_rename":
      return planBatchRename(items);
    case "strip_metadata":
      return planStripMetadata(items);
    case "backup_captions":
      return planBackupCaptions(items);
    case "restore_captions":
      return planRestoreCaptions(items, restore, loading);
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
