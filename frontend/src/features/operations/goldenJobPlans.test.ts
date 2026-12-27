/// <reference types="node" />
import { createElement } from "react";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import type { OperationDrafts } from "@/features/operations/defineOperation";
import { trimVideoOperation } from "@/features/operations/forms/trimVideo";
import { operationPlanToOutcomePlan, type LegendTone } from "@/features/operations/operationPlan";
import { JobSheet, type JobSheetProps } from "@/features/operations/sheet/JobSheet";
import {
  JOB_SHEET_META,
  createBlankShowcaseItem,
  createInitialJobDrafts,
  formatRenameTarget,
  planJob,
  renamePreviewOrder,
  undoKindNote,
  validateJobDraft,
  type JobPlanSources,
  type JobUndoKind,
  type JobValidationContext,
} from "@/features/operations/jobSheetRegistry";
import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import { JOB_TYPES } from "@/entities/operation/jobMeta";
import { formatCount } from "@/shared/lib/format";
import type {
  AutoCaptionPreviewResponse,
  CaptionReadError,
  ComfyPresetSummary,
  ComfyShowcaseItem,
  GalleryItem,
  JobType,
  OperationPlan,
  QualityFinding,
  ResizeSource,
  SizeFit,
  VideoFrameRate,
} from "@/shared/types";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithQueryClient } from "@/test/queryClient";

type ProblemSource = "local" | "server";
type RestorePreviewState = "ready" | "pending" | "error";

interface GoldenEditSpec {
  trim_start?: number;
  trim_end?: number | null;
  scale?: number;
  fit?: SizeFit | null;
  frame_rate?: VideoFrameRate | null;
}

interface GoldenFileSpec {
  name: string;
  media_type: "image" | "video" | "gif" | "audio";
  width: number | null;
  height: number | null;
  duration: number | null;
  size: number;
  modified_at: string;
  description: string | null;
  has_description: boolean;
  has_caption_file: boolean;
  caption_status: "none" | "empty" | "text" | "unreadable";
  caption_extension: ".txt" | ".json" | null;
  caption_read_error: CaptionReadError | null;
  has_backup: boolean;
  has_candidate: boolean;
  has_watermarked_copy: boolean;
  is_animated: boolean;
  issue_fixes: string[];
  rule_findings: string[];
  has_issue_file: boolean;
  has_duplicate_file: boolean;
  quality_findings: QualityFinding[];
  edit_spec?: GoldenEditSpec;
}

interface GoldenContextInput {
  folder_name: string;
  sysprompt_ready: boolean;
  rules_ready: boolean;
  has_caption_backup: boolean;
  vision_ready: boolean;
  vision_unreachable: boolean;
  comfy_ready: boolean;
  comfy_preset: string | null;
  comfy_embedded: boolean;
  comfy_generating: boolean;
  comfy_preset_missing: boolean;
  watermark_image_ready: boolean;
  editing_step: boolean;
  queued_after: string | null;
  restore_preview_state: RestorePreviewState | null;
}

interface GoldenAutoCaptionPreview {
  total: number;
  from_scratch: number;
  drafts: number;
  long_enough: number;
  complete: number;
  videos: number;
  unreadable: number;
  outcomes: Record<string, AutoCaptionPreviewResponse["outcomes"][string]>;
}

interface GoldenReplacePreview {
  total: number;
  matched: number;
  matched_files: string[];
  samples: Array<{ name: string; before: string; after: string }>;
  error: string | null;
}

interface GoldenResizePreview {
  sources: Record<string, ResizeSource>;
}

interface GoldenRestorePreview {
  total: number;
  changed: number;
  missing: number;
  unchanged: number;
  unchanged_files: string[];
  orphaned: number;
  updated_at: string | null;
  samples: Array<{
    name: string;
    file: string;
    current: string | null;
    backup: string;
    error: string | null;
  }>;
}

interface GoldenPreviewInput {
  auto_caption?: GoldenAutoCaptionPreview;
  replace_captions?: GoldenReplacePreview;
  resize?: GoldenResizePreview;
  restore_captions?: GoldenRestorePreview;
  loading?: boolean;
}

interface GoldenScenarioInput {
  file_set: string;
  settings: Record<string, unknown>;
  context: GoldenContextInput;
  preview: GoldenPreviewInput | null;
}

interface GoldenProblem {
  source: ProblemSource;
  message: string;
}

interface GoldenTick {
  name: string;
  tone: LegendTone;
  active: boolean;
  height: number;
  detail: string;
}

interface GoldenLegendEntry {
  key: string;
  tone: LegendTone;
  label: string;
  count: number;
}

interface GoldenPrimaryButton {
  label: string;
  enabled: boolean;
  destructive: boolean;
}

interface GoldenRenamePair {
  source: string;
  target: string;
}

interface GoldenScenarioExpected {
  problems: GoldenProblem[];
  ticks: GoldenTick[];
  legend: GoldenLegendEntry[];
  action_count: number;
  makes: number;
  generates: boolean;
  active_files: string[];
  verb: string | null;
  note: string | null;
  loading: boolean;
  undo_kind: JobUndoKind;
  undo_note: string;
  primary_button: GoldenPrimaryButton;
  footer_summary: string | null;
  rename_preview?: GoldenRenamePair[];
}

interface GoldenScenario {
  id: string;
  job_type: JobType;
  description: string;
  input: GoldenScenarioInput;
  expected: GoldenScenarioExpected;
}

interface GoldenJobPlansDocument {
  schema_version: 1;
  description: string;
  files: Record<string, GoldenFileSpec>;
  file_sets: Record<string, string[]>;
  comfy_presets: Record<string, ComfyPresetSummary>;
  scenarios: GoldenScenario[];
}

interface ScenarioSpec<K extends JobType = JobType> {
  id: string;
  job_type: K;
  description: string;
  file_set: string;
  settings?: Partial<OperationDrafts[K]>;
  context?: Partial<GoldenContextInput>;
  preview?: GoldenPreviewInput;
}

const GOLDEN_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../backend/testdata/golden_job_plans.json",
);

const LONG_PROSE_CAPTION =
  "A quiet stone harbor at dusk with three wooden fishing boats moored along a weathered " +
  "concrete pier. Warm yellow dock lamps reflect across the dark rippled water while low " +
  "clouds drift over distant coastal hills under a pale indigo evening sky, with coiled " +
  "mooring ropes resting near an iron bollard in the foreground.";

const IDEOGRAM_COMPLETE_CAPTION = JSON.stringify({
  high_level_description: "A stone lighthouse beside calm coastal water at dusk.",
  style_description: {
    aesthetics: "crisp editorial photography",
    lighting: "soft twilight",
    photo: "eye-level medium shot",
    medium: "photograph",
  },
  compositional_deconstruction: {
    background: "pale dusk sky over open water",
    elements: [{ description: "stone lighthouse tower", box: [320, 140, 620, 880] }],
  },
});

const IDEOGRAM_EMPTY_CAPTION = JSON.stringify({ high_level_description: "" });
const INVALID_JSON_CAPTION = '{"high_level_description": broken';
const SHARED_STEM_CAPTION = "A green meadow valley between steep granite cliffs.";

function fileSpec(
  name: string,
  overrides: Partial<GoldenFileSpec> & Pick<GoldenFileSpec, "media_type">,
): GoldenFileSpec {
  const isAudio = overrides.media_type === "audio";
  return {
    name,
    width: isAudio ? null : 1920,
    height: isAudio ? null : 1080,
    duration: null,
    size: 1_000_000,
    modified_at: "2026-01-01T10:00:00Z",
    description: null,
    has_description: false,
    has_caption_file: false,
    caption_status: "none",
    caption_extension: null,
    caption_read_error: null,
    has_backup: false,
    has_candidate: false,
    has_watermarked_copy: false,
    is_animated: overrides.media_type === "gif",
    issue_fixes: [],
    rule_findings: [],
    has_issue_file: false,
    has_duplicate_file: false,
    quality_findings: [],
    ...overrides,
  };
}

/** Varied, neutral file fixtures shared across all 19 job types. */
const FILES: Record<string, GoldenFileSpec> = {
  img_missing: fileSpec("alpine_peak.png", {
    media_type: "image",
    width: 2400,
    height: 1600,
    size: 4_200_000,
    modified_at: "2026-01-01T10:00:00Z",
  }),
  img_short_draft: fileSpec("meadow_dawn.jpg", {
    media_type: "image",
    width: 1024,
    height: 1024,
    size: 850_000,
    modified_at: "2026-01-02T10:00:00Z",
    description: "A sunlit meadow with morning mist.",
    has_description: true,
    has_caption_file: true,
    caption_status: "text",
    caption_extension: ".txt",
    has_backup: true,
    has_candidate: true,
    has_watermarked_copy: true,
    issue_fixes: ["Mist is not visible on the left side."],
    rule_findings: ["Avoid starting with 'A '."],
    has_issue_file: true,
    has_duplicate_file: true,
  }),
  img_long_prose: fileSpec("harbor_dusk.webp", {
    media_type: "image",
    width: 1000,
    height: 800,
    size: 620_000,
    modified_at: "2026-01-03T10:00:00Z",
    description: LONG_PROSE_CAPTION,
    has_description: true,
    has_caption_file: true,
    caption_status: "text",
    caption_extension: ".txt",
    quality_findings: [
      {
        check: "low_resolution",
        severity: "warning",
        message: "1000 x 800 px is below the 1024 px target.",
      },
    ],
  }),
  img_empty_caption: fileSpec("forest_trail.png", {
    media_type: "image",
    width: 1920,
    height: 1080,
    size: 2_100_000,
    modified_at: "2026-01-04T10:00:00Z",
    description: null,
    has_description: false,
    has_caption_file: true,
    caption_status: "empty",
    caption_extension: ".txt",
  }),
  img_ideogram_complete: fileSpec("lighthouse_01.jpg", {
    media_type: "image",
    width: 2048,
    height: 2048,
    size: 3_100_000,
    modified_at: "2026-01-05T10:00:00Z",
    description: IDEOGRAM_COMPLETE_CAPTION,
    has_description: true,
    has_caption_file: true,
    caption_status: "text",
    caption_extension: ".json",
  }),
  img_ideogram_empty: fileSpec("canyon_arch.png", {
    media_type: "image",
    width: 512,
    height: 512,
    size: 410_000,
    modified_at: "2026-01-06T10:00:00Z",
    description: IDEOGRAM_EMPTY_CAPTION,
    has_description: true,
    has_caption_file: true,
    caption_status: "text",
    caption_extension: ".json",
  }),
  img_invalid_json: fileSpec("bridge_fog.jpg", {
    media_type: "image",
    width: 1600,
    height: 1200,
    size: 1_400_000,
    modified_at: "2026-01-07T10:00:00Z",
    description: INVALID_JSON_CAPTION,
    has_description: true,
    has_caption_file: true,
    caption_status: "text",
    caption_extension: ".json",
  }),
  img_unreadable_caption: fileSpec("glacier_ridge.png", {
    media_type: "image",
    width: 1600,
    height: 1200,
    size: 1_650_000,
    modified_at: "2026-01-08T10:00:00Z",
    description: null,
    has_description: false,
    has_caption_file: true,
    caption_status: "unreadable",
    caption_extension: ".txt",
    caption_read_error: "encoding",
  }),
  img_animated_webp: fileSpec("waterfall_anim.webp", {
    media_type: "image",
    width: 800,
    height: 600,
    duration: 2.5,
    size: 980_000,
    modified_at: "2026-01-09T10:00:00Z",
    description: "Water cascading over mossy rocks in a bright meadow.",
    has_description: true,
    has_caption_file: true,
    caption_status: "text",
    caption_extension: ".txt",
    is_animated: true,
  }),
  img_bmp_non_trainer: fileSpec("studio_swatch.bmp", {
    media_type: "image",
    width: 2048,
    height: 1536,
    size: 9_437_184,
    modified_at: "2026-01-10T10:00:00Z",
  }),
  img_avif_non_editable: fileSpec("desert_dunes.avif", {
    media_type: "image",
    width: 2048,
    height: 1536,
    size: 510_000,
    modified_at: "2026-01-11T10:00:00Z",
  }),
  img_tiny_cell: fileSpec("icon_tile.png", {
    media_type: "image",
    width: 24,
    height: 24,
    size: 1_200,
    modified_at: "2026-01-12T10:00:00Z",
  }),
  shared_png: fileSpec("shared_valley.png", {
    media_type: "image",
    width: 1920,
    height: 1280,
    size: 2_500_000,
    modified_at: "2026-01-13T10:00:00Z",
    description: SHARED_STEM_CAPTION,
    has_description: true,
    has_caption_file: true,
    caption_status: "text",
    caption_extension: ".txt",
  }),
  shared_jpg: fileSpec("shared_valley.jpg", {
    media_type: "image",
    width: 1920,
    height: 1280,
    size: 1_100_000,
    modified_at: "2026-01-13T10:00:00Z",
    description: SHARED_STEM_CAPTION,
    has_description: true,
    has_caption_file: true,
    caption_status: "text",
    caption_extension: ".txt",
  }),
  gif_loop: fileSpec("lantern_loop.gif", {
    media_type: "gif",
    width: 480,
    height: 480,
    duration: 3.0,
    size: 740_000,
    modified_at: "2026-01-14T10:00:00Z",
  }),
  vid_long_raw: fileSpec("river_pan.mp4", {
    media_type: "video",
    width: 1920,
    height: 1080,
    duration: 14.5,
    size: 18_500_000,
    modified_at: "2026-01-15T10:00:00Z",
  }),
  vid_short_raw: fileSpec("breeze_clip.mov", {
    media_type: "video",
    width: 1280,
    height: 720,
    duration: 3.2,
    size: 5_200_000,
    modified_at: "2026-01-16T10:00:00Z",
    description: "Tall grass swaying across a meadow.",
    has_description: true,
    has_caption_file: true,
    caption_status: "text",
    caption_extension: ".txt",
  }),
  vid_boundary_5s: fileSpec("exact_five.m4v", {
    media_type: "video",
    width: 1280,
    height: 720,
    duration: 5.0,
    size: 6_400_000,
    modified_at: "2026-01-17T10:00:00Z",
  }),
  vid_trimmed_edited: fileSpec("edited_coast.mp4", {
    media_type: "video",
    width: 1280,
    height: 720,
    duration: 4.0,
    size: 4_800_000,
    modified_at: "2026-01-18T10:00:00Z",
    has_backup: true,
    has_candidate: true,
    edit_spec: { trim_start: 0.5, trim_end: 4.5 },
  }),
  vid_long_edited: fileSpec("edited_valley.mp4", {
    media_type: "video",
    width: 1280,
    height: 720,
    duration: 9.5,
    size: 10_200_000,
    modified_at: "2026-01-18T12:00:00Z",
    has_backup: true,
    edit_spec: { trim_start: 1.0, trim_end: 10.5 },
  }),
  vid_too_short_small: fileSpec("flash_cut.mp4", {
    media_type: "video",
    width: 1280,
    height: 720,
    duration: 0.4,
    size: 900_000,
    modified_at: "2026-01-19T10:00:00Z",
  }),
  vid_mkv_non_editable: fileSpec("archive_reel.mkv", {
    media_type: "video",
    width: 320,
    height: 240,
    duration: 8.0,
    size: 3_100_000,
    modified_at: "2026-01-20T10:00:00Z",
  }),
  audio_captioned: fileSpec("ambient_rain.wav", {
    media_type: "audio",
    duration: 12.0,
    size: 2_116_800,
    modified_at: "2026-01-21T10:00:00Z",
    description: "Steady rain falling onto a quiet meadow.",
    has_description: true,
    has_caption_file: true,
    caption_status: "text",
    caption_extension: ".txt",
  }),
  audio_uncaptioned: fileSpec("wind_chimes.mp3", {
    media_type: "audio",
    duration: 6.5,
    size: 160_000,
    modified_at: "2026-01-22T10:00:00Z",
  }),
  // Focused edited-resize fixtures.
  img_shrunk_edited: fileSpec("shrunk_edit.jpg", {
    media_type: "image",
    width: 512,
    height: 512,
    size: 240_000,
    modified_at: "2026-02-01T10:00:00Z",
    has_backup: true,
    edit_spec: {
      fit: { megapixels: 0.25, multiple: 16, mode: "larger" },
      scale: 1,
    },
  }),
  img_same_fit_edited: fileSpec("same_fit_edit.jpg", {
    media_type: "image",
    width: 1024,
    height: 1024,
    size: 520_000,
    modified_at: "2026-02-02T10:00:00Z",
    has_backup: true,
    edit_spec: {
      fit: { megapixels: 1, multiple: 16, mode: "larger" },
      scale: 1,
    },
  }),
  img_scaled_edited: fileSpec("scaled_edit.png", {
    media_type: "image",
    width: 1000,
    height: 1000,
    size: 800_000,
    modified_at: "2026-02-03T10:00:00Z",
    has_backup: true,
    edit_spec: { fit: null, scale: 0.5 },
  }),
  img_color_only_edited: fileSpec("color_only_edit.png", {
    media_type: "image",
    width: 1024,
    height: 1024,
    size: 920_000,
    modified_at: "2026-02-04T10:00:00Z",
    has_backup: true,
    edit_spec: { fit: null, scale: 1 },
  }),
  vid_retimed_edited: fileSpec("retimed_clip.mp4", {
    media_type: "video",
    width: 1344,
    height: 752,
    duration: 4.5,
    size: 5_500_000,
    modified_at: "2026-02-05T10:00:00Z",
    has_backup: true,
    edit_spec: {
      fit: { megapixels: 1, multiple: 16, mode: "larger" },
      scale: 1,
      frame_rate: 24,
    },
  }),
  // Focused rename-order fixtures (out-of-order timestamps + case-insensitive tie-break).
  rename_zeta: fileSpec("zeta.png", {
    media_type: "image",
    width: 1024,
    height: 1024,
    size: 500_000,
    modified_at: "2026-01-01T08:00:00Z",
  }),
  rename_beta_upper: fileSpec("Beta.JPG", {
    media_type: "image",
    width: 1024,
    height: 1024,
    size: 500_000,
    modified_at: "2026-01-02T08:00:00Z",
  }),
  rename_alpha: fileSpec("alpha.png", {
    media_type: "image",
    width: 1024,
    height: 1024,
    size: 500_000,
    modified_at: "2026-01-02T08:00:00Z",
  }),
};

const FILE_SETS: Record<string, string[]> = {
  mixed: [
    "img_missing",
    "img_short_draft",
    "img_long_prose",
    "img_empty_caption",
    "img_ideogram_complete",
    "img_ideogram_empty",
    "img_invalid_json",
    "img_unreadable_caption",
    "img_animated_webp",
    "img_bmp_non_trainer",
    "img_avif_non_editable",
    "img_tiny_cell",
    "shared_png",
    "shared_jpg",
    "gif_loop",
    "vid_long_raw",
    "vid_short_raw",
    "vid_boundary_5s",
    "vid_trimmed_edited",
    "vid_too_short_small",
    "vid_mkv_non_editable",
    "audio_captioned",
    "audio_uncaptioned",
  ],
  no_audio: ["img_missing", "img_short_draft", "vid_long_raw", "vid_trimmed_edited"],
  single_captioned: ["img_short_draft"],
  trim_videos: [
    "vid_long_raw",
    "vid_long_edited",
    "vid_short_raw",
    "vid_boundary_5s",
    "vid_trimmed_edited",
    "vid_too_short_small",
    "vid_mkv_non_editable",
    "img_missing",
    "gif_loop",
    "audio_captioned",
  ],
  edited_resize: [
    "img_shrunk_edited",
    "img_same_fit_edited",
    "img_scaled_edited",
    "img_color_only_edited",
    "vid_retimed_edited",
  ],
  rename_order: ["rename_beta_upper", "rename_alpha", "rename_zeta", "audio_captioned"],
  empty: [],
};

const COMFY_PRESETS: Record<string, ComfyPresetSummary> = {
  upscale_image: {
    name: "upscale_image",
    source_kind: "image",
    generates: false,
    accepts_prompt: true,
    accepts_seed: true,
    accepts_generation_seed: true,
    accepts_loras: true,
    inputs: [
      { name: "Steps", kind: "integer", default: 20 },
      { name: "CFG", kind: "number", default: 3.5 },
      { name: "Style", kind: "text", default: "" },
    ],
  },
  enhance_video: {
    name: "enhance_video",
    source_kind: "video",
    generates: false,
    accepts_prompt: true,
    accepts_seed: true,
    accepts_generation_seed: true,
    accepts_loras: false,
    inputs: [],
  },
  text_to_image: {
    name: "text_to_image",
    source_kind: null,
    generates: true,
    accepts_prompt: true,
    accepts_seed: true,
    accepts_generation_seed: true,
    accepts_loras: true,
    inputs: [
      { name: "Steps", kind: "integer", default: 28 },
      { name: "CFG", kind: "number", default: 4.0 },
    ],
  },
  portrait_lora: {
    name: "portrait_lora",
    source_kind: null,
    generates: true,
    accepts_prompt: true,
    accepts_seed: true,
    accepts_generation_seed: true,
    accepts_loras: true,
    inputs: [],
  },
};

const BASE_CONTEXT: GoldenContextInput = {
  folder_name: "dataset",
  sysprompt_ready: true,
  rules_ready: true,
  has_caption_backup: true,
  vision_ready: true,
  vision_unreachable: false,
  comfy_ready: true,
  comfy_preset: null,
  comfy_embedded: false,
  comfy_generating: false,
  comfy_preset_missing: false,
  watermark_image_ready: false,
  editing_step: false,
  queued_after: null,
  restore_preview_state: null,
};

function showcaseItem(label: string, promptText: string, enabled = true): ComfyShowcaseItem {
  return {
    ...createBlankShowcaseItem(),
    label,
    prompt_text: promptText,
    enabled,
  };
}

const AUTO_CAPTION_TEXT_PREVIEW: GoldenAutoCaptionPreview = {
  total: 20,
  from_scratch: 12,
  drafts: 6,
  long_enough: 1,
  complete: 0,
  videos: 0,
  unreadable: 1,
  outcomes: {
    "alpine_peak.png": "from_scratch",
    "meadow_dawn.jpg": "draft",
    "harbor_dusk.webp": "long_enough",
    "forest_trail.png": "from_scratch",
    "lighthouse_01.jpg": "draft",
    "canyon_arch.png": "from_scratch",
    "bridge_fog.jpg": "draft",
    "glacier_ridge.png": "unreadable",
    "waterfall_anim.webp": "draft",
    "studio_swatch.bmp": "from_scratch",
    "desert_dunes.avif": "from_scratch",
    "icon_tile.png": "from_scratch",
    "shared_valley.png": "draft",
    "shared_valley.jpg": "draft",
    "lantern_loop.gif": "from_scratch",
    "river_pan.mp4": "from_scratch",
    "breeze_clip.mov": "draft",
    "exact_five.m4v": "from_scratch",
    "edited_coast.mp4": "from_scratch",
    "flash_cut.mp4": "from_scratch",
    "archive_reel.mkv": "from_scratch",
  },
};

const AUTO_CAPTION_IDEOGRAM_PREVIEW: GoldenAutoCaptionPreview = {
  total: 20,
  from_scratch: 7,
  drafts: 4,
  long_enough: 0,
  complete: 1,
  videos: 6,
  unreadable: 2,
  outcomes: {
    "alpine_peak.png": "from_scratch",
    "meadow_dawn.jpg": "draft",
    "harbor_dusk.webp": "draft",
    "forest_trail.png": "from_scratch",
    "lighthouse_01.jpg": "complete",
    "canyon_arch.png": "from_scratch",
    "bridge_fog.jpg": "unreadable",
    "glacier_ridge.png": "unreadable",
    "waterfall_anim.webp": "draft",
    "studio_swatch.bmp": "from_scratch",
    "desert_dunes.avif": "from_scratch",
    "icon_tile.png": "from_scratch",
    "shared_valley.png": "draft",
    "shared_valley.jpg": "draft",
    "lantern_loop.gif": "from_scratch",
    "river_pan.mp4": "video",
    "breeze_clip.mov": "video",
    "exact_five.m4v": "video",
    "edited_coast.mp4": "video",
    "flash_cut.mp4": "video",
    "archive_reel.mkv": "video",
  },
};

const REPLACE_MEADOW_PREVIEW: GoldenReplacePreview = {
  total: 20,
  matched: 4,
  matched_files: [
    "meadow_dawn.jpg",
    "waterfall_anim.webp",
    "shared_valley.png",
    "shared_valley.jpg",
    "breeze_clip.mov",
  ],
  samples: [
    {
      name: "meadow_dawn.jpg",
      before: "A sunlit meadow with morning mist.",
      after: "A sunlit pasture with morning mist.",
    },
    {
      name: "waterfall_anim.webp",
      before: "Water cascading over mossy rocks in a bright meadow.",
      after: "Water cascading over mossy rocks in a bright pasture.",
    },
    {
      name: "shared_valley.png",
      before: SHARED_STEM_CAPTION,
      after: "A green pasture valley between steep granite cliffs.",
    },
  ],
  error: null,
};

const REPLACE_PREPEND_PREVIEW: GoldenReplacePreview = {
  total: 20,
  matched: 8,
  matched_files: [
    "meadow_dawn.jpg",
    "harbor_dusk.webp",
    "lighthouse_01.jpg",
    "canyon_arch.png",
    "bridge_fog.jpg",
    "waterfall_anim.webp",
    "shared_valley.png",
    "shared_valley.jpg",
    "breeze_clip.mov",
  ],
  samples: [
    {
      name: "meadow_dawn.jpg",
      before: "A sunlit meadow with morning mist.",
      after: "photo of A sunlit meadow with morning mist.",
    },
  ],
  error: null,
};

const EDITED_RESIZE_PREVIEW: GoldenResizePreview = {
  sources: {
    "shrunk_edit.jpg": {
      width: 4096,
      height: 4096,
      fit: { megapixels: 0.25, multiple: 16, mode: "larger" },
      scale: 1,
      frame_rate: null,
    },
    "same_fit_edit.jpg": {
      width: 2048,
      height: 2048,
      fit: { megapixels: 1, multiple: 16, mode: "larger" },
      scale: 1,
      frame_rate: null,
    },
    "scaled_edit.png": {
      width: 2000,
      height: 2000,
      fit: null,
      scale: 0.5,
      frame_rate: null,
    },
    "color_only_edit.png": {
      width: 1024,
      height: 1024,
      fit: null,
      scale: 1,
      frame_rate: null,
    },
    "retimed_clip.mp4": {
      width: 1920,
      height: 1080,
      fit: { megapixels: 1, multiple: 16, mode: "larger" },
      scale: 1,
      frame_rate: 24,
    },
  },
};

const RESTORE_MIXED_PREVIEW: GoldenRestorePreview = {
  total: 5,
  changed: 1,
  missing: 1,
  unchanged: 2,
  unchanged_files: ["harbor_dusk.webp", "shared_valley.png"],
  orphaned: 1,
  updated_at: "2026-01-25T12:00:00Z",
  samples: [
    {
      name: "meadow_dawn.jpg",
      file: "meadow_dawn.jpg",
      current: "A sunlit meadow with morning mist.",
      backup: "An alpine meadow before sunrise.",
      error: null,
    },
    {
      name: "alpine_peak.png",
      file: "alpine_peak.png",
      current: null,
      backup: "Snowy granite peaks against a clear blue sky.",
      error: null,
    },
  ],
};

function defineScenario<K extends JobType>(spec: ScenarioSpec<K>): ScenarioSpec<K> {
  return spec;
}

const SCENARIO_SPECS: readonly ScenarioSpec[] = [
  // 1. auto_caption
  defineScenario({
    id: "auto_caption/default_text_preview",
    job_type: "auto_caption",
    description: "Prose format with server preview including shared stem, draft, long, unreadable.",
    file_set: "mixed",
    settings: { caption_format: "text" },
    preview: { auto_caption: AUTO_CAPTION_TEXT_PREVIEW },
  }),
  defineScenario({
    id: "auto_caption/ideogram_preview",
    job_type: "auto_caption",
    description: "Ideogram 4 format skipping videos and complete captions, flagging invalid JSON.",
    file_set: "mixed",
    settings: { caption_format: "ideogram" },
    preview: { auto_caption: AUTO_CAPTION_IDEOGRAM_PREVIEW },
  }),
  defineScenario({
    id: "auto_caption/loading_fallback",
    job_type: "auto_caption",
    description: "Initial loading state before the server preview arrives.",
    file_set: "mixed",
    settings: { caption_format: "ideogram" },
  }),
  defineScenario({
    id: "auto_caption/missing_sysprompt",
    job_type: "auto_caption",
    description: "Folder lacks an applicable .sysprompt instruction file.",
    file_set: "no_audio",
    context: { sysprompt_ready: false },
  }),
  defineScenario({
    id: "auto_caption/vision_unreachable",
    job_type: "auto_caption",
    description: "Vision server is offline.",
    file_set: "no_audio",
    context: { vision_unreachable: true },
  }),
  defineScenario({
    id: "auto_caption/vision_checking",
    job_type: "auto_caption",
    description: "Vision server availability check is still pending.",
    file_set: "no_audio",
    context: { vision_ready: false },
  }),
  defineScenario({
    id: "auto_caption/editing_step_bypasses_server_checks",
    job_type: "auto_caption",
    description: "Workflow step editor skips folder instruction and service readiness checks.",
    file_set: "no_audio",
    context: { editing_step: true, sysprompt_ready: false, vision_unreachable: true },
  }),
  defineScenario({
    id: "auto_caption/empty_scope",
    job_type: "auto_caption",
    description: "Empty folder produces zero actions and disables submission.",
    file_set: "empty",
  }),

  // 2. set_captions
  defineScenario({
    id: "set_captions/default_write_missing",
    job_type: "set_captions",
    description: "Writes missing, empty, and blank-Ideogram captions while keeping existing ones.",
    file_set: "mixed",
    settings: {
      caption: "A neutral mountain landscape.",
      caption_format: "text",
      overwrite: false,
    },
  }),
  defineScenario({
    id: "set_captions/overwrite_existing",
    job_type: "set_captions",
    description: "Overwrites existing and unreadable captions with shared-stem deduplication.",
    file_set: "mixed",
    settings: {
      caption: "A neutral mountain landscape.",
      caption_format: "ideogram",
      overwrite: true,
    },
  }),
  defineScenario({
    id: "set_captions/clear_captions",
    job_type: "set_captions",
    description: "Blank text with overwrite enabled switches to Clear N captions mode.",
    file_set: "mixed",
    settings: { caption: "   ", caption_format: "text", overwrite: true },
  }),
  defineScenario({
    id: "set_captions/clear_single_caption",
    job_type: "set_captions",
    description: "Clearing a single captioned file uses singular button verb.",
    file_set: "single_captioned",
    settings: { caption: "", caption_format: "text", overwrite: true },
  }),
  defineScenario({
    id: "set_captions/invalid_empty_caption",
    job_type: "set_captions",
    description: "Empty caption without overwrite reports a local validation problem.",
    file_set: "no_audio",
    settings: { caption: "   ", caption_format: "text", overwrite: false },
  }),
  defineScenario({
    id: "set_captions/empty_scope",
    job_type: "set_captions",
    description: "Empty scope disables submission even with valid text.",
    file_set: "empty",
    settings: {
      caption: "A neutral mountain landscape.",
      caption_format: "text",
      overwrite: false,
    },
  }),

  // 3. replace_captions
  defineScenario({
    id: "replace_captions/replace_with_preview",
    job_type: "replace_captions",
    description: "Literal search and replace with server preview counting shared stems once.",
    file_set: "mixed",
    settings: {
      mode: "replace",
      search: "meadow",
      replacement: "pasture",
      use_regex: false,
      case_sensitive: false,
      backup: true,
    },
    preview: { replace_captions: REPLACE_MEADOW_PREVIEW },
  }),
  defineScenario({
    id: "replace_captions/prepend_mode",
    job_type: "replace_captions",
    description: "Prepend mode adds a prefix across readable captions.",
    file_set: "mixed",
    settings: { mode: "prepend", search: "", replacement: "photo of ", backup: true },
    preview: { replace_captions: REPLACE_PREPEND_PREVIEW },
  }),
  defineScenario({
    id: "replace_captions/no_matches",
    job_type: "replace_captions",
    description: "Valid search term matching zero captions disables submission.",
    file_set: "mixed",
    settings: { mode: "replace", search: "nonexistent", replacement: "other" },
    preview: {
      replace_captions: { total: 20, matched: 0, matched_files: [], samples: [], error: null },
    },
  }),
  defineScenario({
    id: "replace_captions/invalid_empty_search",
    job_type: "replace_captions",
    description: "Empty search field in replace mode reports a local validation problem.",
    file_set: "no_audio",
    settings: { mode: "replace", search: "", replacement: "pasture" },
  }),
  defineScenario({
    id: "replace_captions/invalid_empty_append",
    job_type: "replace_captions",
    description: "Whitespace-only text in append mode reports a local validation problem.",
    file_set: "no_audio",
    settings: { mode: "append", search: "", replacement: "   " },
  }),
  defineScenario({
    id: "replace_captions/server_invalid_regex",
    job_type: "replace_captions",
    description: "Malformed regular expression surfaces the server preview error.",
    file_set: "no_audio",
    settings: { mode: "replace", search: "[unclosed", replacement: "", use_regex: true },
    preview: {
      replace_captions: {
        total: 0,
        matched: 0,
        matched_files: [],
        samples: [],
        error: "Invalid regular expression: unterminated character set at position 0",
      },
    },
  }),
  defineScenario({
    id: "replace_captions/empty_scope",
    job_type: "replace_captions",
    description: "Empty folder disables submission.",
    file_set: "empty",
    settings: { mode: "replace", search: "meadow", replacement: "pasture" },
  }),

  // 4. edit_captions
  defineScenario({
    id: "edit_captions/default",
    job_type: "edit_captions",
    description: "Rewrites readable captions while skipping missing, empty, unreadable, and audio.",
    file_set: "mixed",
    settings: { instruction: "Make each caption concise." },
  }),
  defineScenario({
    id: "edit_captions/no_audio",
    job_type: "edit_captions",
    description: "Omits the rare audio legend row when no audio files are present.",
    file_set: "no_audio",
    settings: { instruction: "Remove redundant adjectives." },
  }),
  defineScenario({
    id: "edit_captions/invalid_empty_instruction",
    job_type: "edit_captions",
    description: "Blank instruction reports a local validation problem.",
    file_set: "no_audio",
    settings: { instruction: "   " },
  }),
  defineScenario({
    id: "edit_captions/vision_unreachable",
    job_type: "edit_captions",
    description: "Unreachable vision server blocks starting.",
    file_set: "no_audio",
    settings: { instruction: "Shorten to one sentence." },
    context: { vision_unreachable: true },
  }),
  defineScenario({
    id: "edit_captions/vision_checking",
    job_type: "edit_captions",
    description: "Pending vision probe blocks starting.",
    file_set: "no_audio",
    settings: { instruction: "Shorten to one sentence." },
    context: { vision_ready: false },
  }),
  defineScenario({
    id: "edit_captions/empty_scope",
    job_type: "edit_captions",
    description: "Empty scope disables submission.",
    file_set: "empty",
    settings: { instruction: "Shorten to one sentence." },
  }),

  // 5. verify_captions
  defineScenario({
    id: "verify_captions/default",
    job_type: "verify_captions",
    description: "Verifies readable captions and skips uncaptioned, unreadable, and audio files.",
    file_set: "mixed",
  }),
  defineScenario({
    id: "verify_captions/vision_unreachable",
    job_type: "verify_captions",
    description: "Unreachable vision server reports a server problem.",
    file_set: "no_audio",
    context: { vision_unreachable: true },
  }),
  defineScenario({
    id: "verify_captions/vision_checking",
    job_type: "verify_captions",
    description: "Pending vision server check reports a server problem.",
    file_set: "no_audio",
    context: { vision_ready: false },
  }),
  defineScenario({
    id: "verify_captions/empty_scope",
    job_type: "verify_captions",
    description: "Empty scope disables submission.",
    file_set: "empty",
  }),

  // 6. check_caption_rules
  defineScenario({
    id: "check_caption_rules/default",
    job_type: "check_caption_rules",
    description: "Checks readable captions against folder rules without a vision model.",
    file_set: "mixed",
  }),
  defineScenario({
    id: "check_caption_rules/missing_rules",
    job_type: "check_caption_rules",
    description: "Missing .captionrules instruction file reports a server problem.",
    file_set: "no_audio",
    context: { rules_ready: false },
  }),
  defineScenario({
    id: "check_caption_rules/editing_step_without_rules",
    job_type: "check_caption_rules",
    description: "Workflow step editor does not require folder rules up front.",
    file_set: "no_audio",
    context: { editing_step: true, rules_ready: false },
  }),
  defineScenario({
    id: "check_caption_rules/empty_scope",
    job_type: "check_caption_rules",
    description: "Empty scope disables submission.",
    file_set: "empty",
  }),

  // 7. backup_captions
  defineScenario({
    id: "backup_captions/default",
    job_type: "backup_captions",
    description: "Copies every visual file with a caption sidecar, including empty and unreadable.",
    file_set: "mixed",
  }),
  defineScenario({
    id: "backup_captions/no_audio",
    job_type: "backup_captions",
    description: "Omits audio legend row when no audio files exist.",
    file_set: "no_audio",
  }),
  defineScenario({
    id: "backup_captions/empty_scope",
    job_type: "backup_captions",
    description: "Empty scope disables submission.",
    file_set: "empty",
  }),

  // 8. restore_captions
  defineScenario({
    id: "restore_captions/with_preview_and_orphan",
    job_type: "restore_captions",
    description: "Restores differing and missing captions and notes a singular orphaned backup.",
    file_set: "mixed",
    context: { has_caption_backup: true, restore_preview_state: "ready" },
    preview: { restore_captions: RESTORE_MIXED_PREVIEW },
  }),
  defineScenario({
    id: "restore_captions/multiple_orphans",
    job_type: "restore_captions",
    description: "Notes plural orphaned backups when multiple backups have no matching media.",
    file_set: "no_audio",
    context: { has_caption_backup: true, restore_preview_state: "ready" },
    preview: {
      restore_captions: {
        total: 3,
        changed: 1,
        missing: 0,
        unchanged: 0,
        unchanged_files: [],
        orphaned: 2,
        updated_at: "2026-01-25T12:00:00Z",
        samples: [
          {
            name: "meadow_dawn.jpg",
            file: "meadow_dawn.jpg",
            current: "A sunlit meadow with morning mist.",
            backup: "An alpine meadow before sunrise.",
            error: null,
          },
        ],
      },
    },
  }),
  defineScenario({
    id: "restore_captions/all_unchanged",
    job_type: "restore_captions",
    description: "All backed-up captions match current captions, leaving zero actions.",
    file_set: "no_audio",
    context: { has_caption_backup: true, restore_preview_state: "ready" },
    preview: {
      restore_captions: {
        total: 4,
        changed: 0,
        missing: 0,
        unchanged: 4,
        unchanged_files: [
          "alpine_peak.png",
          "meadow_dawn.jpg",
          "river_pan.mp4",
          "edited_coast.mp4",
        ],
        orphaned: 0,
        updated_at: "2026-01-25T12:00:00Z",
        samples: [],
      },
    },
  }),
  defineScenario({
    id: "restore_captions/preview_error_fallback",
    job_type: "restore_captions",
    description: "Preview error still enables submission with the Restore captions fallback label.",
    file_set: "no_audio",
    context: { has_caption_backup: true, restore_preview_state: "error" },
  }),
  defineScenario({
    id: "restore_captions/no_backup",
    job_type: "restore_captions",
    description: "Folder without a .backup directory reports a server problem.",
    file_set: "no_audio",
    context: { has_caption_backup: false },
  }),
  defineScenario({
    id: "restore_captions/empty_scope",
    job_type: "restore_captions",
    description: "Empty folder with empty backup preview disables submission.",
    file_set: "empty",
    context: { has_caption_backup: true, restore_preview_state: "ready" },
    preview: {
      restore_captions: {
        total: 0,
        changed: 0,
        missing: 0,
        unchanged: 0,
        unchanged_files: [],
        orphaned: 0,
        updated_at: null,
        samples: [],
      },
    },
  }),

  // 9. find_duplicates
  defineScenario({
    id: "find_duplicates/default_near",
    job_type: "find_duplicates",
    description:
      "Compares all visual media including GIF, WebP, AVIF, and MKV while skipping audio.",
    file_set: "mixed",
    settings: { threshold: "near" },
  }),
  defineScenario({
    id: "find_duplicates/exact_no_audio",
    job_type: "find_duplicates",
    description: "Exact threshold without audio omits the rare audio legend row.",
    file_set: "no_audio",
    settings: { threshold: "exact" },
  }),
  defineScenario({
    id: "find_duplicates/empty_scope",
    job_type: "find_duplicates",
    description: "Empty scope disables submission.",
    file_set: "empty",
    settings: { threshold: "loose" },
  }),

  // 10. check_quality
  defineScenario({
    id: "check_quality/default",
    job_type: "check_quality",
    description: "Default training targets classify large, small/non-trainer, and clip length.",
    file_set: "mixed",
  }),
  defineScenario({
    id: "check_quality/strict_bounds",
    job_type: "check_quality",
    description: "Higher resolutions and narrower clip lengths flag additional files.",
    file_set: "mixed",
    settings: {
      resolution: 2048,
      video_resolution: 1080,
      fps: 24,
      min_seconds: 4,
      max_seconds: 6,
    },
  }),
  defineScenario({
    id: "check_quality/invalid_image_resolution",
    job_type: "check_quality",
    description: "Image resolution below minimum reports a local validation problem.",
    file_set: "no_audio",
    settings: { resolution: 64 },
  }),
  defineScenario({
    id: "check_quality/invalid_video_resolution",
    job_type: "check_quality",
    description: "Video resolution above maximum reports a local validation problem.",
    file_set: "no_audio",
    settings: { video_resolution: 8192 },
  }),
  defineScenario({
    id: "check_quality/invalid_min_seconds",
    job_type: "check_quality",
    description: "Negative shortest clip length reports a local validation problem.",
    file_set: "no_audio",
    settings: { min_seconds: -1 },
  }),
  defineScenario({
    id: "check_quality/invalid_max_seconds",
    job_type: "check_quality",
    description: "Zero longest clip length reports a local validation problem.",
    file_set: "no_audio",
    settings: { max_seconds: 0 },
  }),
  defineScenario({
    id: "check_quality/invalid_min_exceeds_max",
    job_type: "check_quality",
    description: "Shortest clip longer than longest clip reports a local validation problem.",
    file_set: "no_audio",
    settings: { min_seconds: 12, max_seconds: 10 },
  }),
  defineScenario({
    id: "check_quality/empty_scope",
    job_type: "check_quality",
    description: "Empty scope disables submission.",
    file_set: "empty",
  }),

  // 11. auto_adjust
  defineScenario({
    id: "auto_adjust/default",
    job_type: "auto_adjust",
    description: "Adjusts editable images and videos while skipping AVIF, GIF, MKV, and audio.",
    file_set: "mixed",
    settings: { replace_adjustments: false, reset_adjustments: false },
  }),
  defineScenario({
    id: "auto_adjust/replace_adjustments",
    job_type: "auto_adjust",
    description: "Replacing earlier adjustments targets the same editable media set.",
    file_set: "mixed",
    settings: { replace_adjustments: true, reset_adjustments: false },
  }),
  defineScenario({
    id: "auto_adjust/reset_adjustments",
    job_type: "auto_adjust",
    description: "Reset mode acts only on editable files that have an original backup.",
    file_set: "mixed",
    settings: { replace_adjustments: false, reset_adjustments: true },
  }),
  defineScenario({
    id: "auto_adjust/empty_scope",
    job_type: "auto_adjust",
    description: "Empty scope disables submission.",
    file_set: "empty",
  }),

  // 12. resize
  defineScenario({
    id: "resize/default_larger_without_preview",
    job_type: "resize",
    description: "Larger-only mode without server preview warns that edited files may differ.",
    file_set: "mixed",
    settings: { megapixels: 2, multiple: 32, mode: "larger", frame_rate: null, reset_size: false },
  }),
  defineScenario({
    id: "resize/both_mode_enlarge_and_shrink",
    job_type: "resize",
    description: "Both mode shrinks oversized files and enlarges smaller ones.",
    file_set: "mixed",
    settings: { megapixels: 2, multiple: 32, mode: "both", frame_rate: null, reset_size: false },
  }),
  defineScenario({
    id: "resize/smaller_mode",
    job_type: "resize",
    description: "Only-smaller mode enlarges smaller files and grid-trims or keeps larger ones.",
    file_set: "mixed",
    settings: {
      megapixels: 2,
      multiple: 32,
      mode: "smaller",
      frame_rate: null,
      reset_size: false,
    },
  }),
  defineScenario({
    id: "resize/edited_with_preview_retime",
    job_type: "resize",
    description: "Server preview plans from original sizes and retimes a matching-fit video.",
    file_set: "edited_resize",
    settings: { megapixels: 1, multiple: 16, mode: "larger", frame_rate: 16, reset_size: false },
    preview: { resize: EDITED_RESIZE_PREVIEW },
  }),
  defineScenario({
    id: "resize/edited_with_preview_same_fps",
    job_type: "resize",
    description: "Matching stored fit and frame rate leaves the edited video untouched.",
    file_set: "edited_resize",
    settings: { megapixels: 1, multiple: 16, mode: "larger", frame_rate: 24, reset_size: false },
    preview: { resize: EDITED_RESIZE_PREVIEW },
  }),
  defineScenario({
    id: "resize/edited_skip_previously_scaled",
    job_type: "resize",
    description: "A previously scaled file is left alone when a larger budget skips it.",
    file_set: "edited_resize",
    settings: { megapixels: 20, multiple: 16, mode: "larger", frame_rate: null, reset_size: false },
    preview: { resize: EDITED_RESIZE_PREVIEW },
  }),
  defineScenario({
    id: "resize/reset_size_with_preview",
    job_type: "resize",
    description: "Resetting size clears only files with a stored fit or non-unit scale.",
    file_set: "edited_resize",
    settings: { megapixels: 1, multiple: 16, mode: "larger", frame_rate: null, reset_size: true },
    preview: { resize: EDITED_RESIZE_PREVIEW },
  }),
  defineScenario({
    id: "resize/reset_ignores_out_of_range_megapixels",
    job_type: "resize",
    description: "Reset mode ignores an out-of-range megapixels value in the draft.",
    file_set: "edited_resize",
    settings: { megapixels: 0, multiple: 16, mode: "larger", frame_rate: null, reset_size: true },
    preview: { resize: EDITED_RESIZE_PREVIEW },
  }),
  defineScenario({
    id: "resize/invalid_megapixels",
    job_type: "resize",
    description: "Zero megapixels reports a local validation problem.",
    file_set: "no_audio",
    settings: { megapixels: 0, multiple: 32, mode: "larger", reset_size: false },
  }),
  defineScenario({
    id: "resize/invalid_multiple",
    job_type: "resize",
    description: "Multiple above 256 reports a local validation problem.",
    file_set: "no_audio",
    settings: { megapixels: 2, multiple: 300, mode: "larger", reset_size: false },
  }),
  defineScenario({
    id: "resize/empty_scope",
    job_type: "resize",
    description: "Empty scope disables submission.",
    file_set: "empty",
  }),

  // 13. trim_video (T2.2 pilot)
  defineScenario({
    id: "trim_video/default_5s_mixed",
    job_type: "trim_video",
    description: "Default 5s trim shortens overlong editable videos and keeps 5.0s exact boundary.",
    file_set: "mixed",
    settings: { max_seconds: 5, keep: "start", reset_trim: false },
  }),
  defineScenario({
    id: "trim_video/shorter_3s_middle",
    job_type: "trim_video",
    description: "Shorter 3s limit keeping middle shortens all editable videos above 3s.",
    file_set: "trim_videos",
    settings: { max_seconds: 3, keep: "middle", reset_trim: false },
  }),
  defineScenario({
    id: "trim_video/long_limit_nothing_to_do",
    job_type: "trim_video",
    description: "Limit longer than every clip leaves zero actions and disables submission.",
    file_set: "trim_videos",
    settings: { max_seconds: 20, keep: "end", reset_trim: false },
  }),
  defineScenario({
    id: "trim_video/reset_trim",
    job_type: "trim_video",
    description: "Reset mode clears trims on edited editable videos and leaves unedited ones.",
    file_set: "trim_videos",
    settings: { max_seconds: 5, keep: "start", reset_trim: true },
  }),
  defineScenario({
    id: "trim_video/invalid_max_too_low",
    job_type: "trim_video",
    description: "Length below 0.5s reports a local validation problem.",
    file_set: "trim_videos",
    settings: { max_seconds: 0.25, keep: "start", reset_trim: false },
  }),
  defineScenario({
    id: "trim_video/invalid_max_too_high",
    job_type: "trim_video",
    description: "Length above 3600s reports a local validation problem.",
    file_set: "trim_videos",
    settings: { max_seconds: 3601, keep: "start", reset_trim: false },
  }),
  defineScenario({
    id: "trim_video/reset_ignores_out_of_range_max",
    job_type: "trim_video",
    description: "Reset mode ignores an out-of-range max_seconds value in the draft.",
    file_set: "trim_videos",
    settings: { max_seconds: 0, keep: "start", reset_trim: true },
  }),
  defineScenario({
    id: "trim_video/empty_scope",
    job_type: "trim_video",
    description: "Empty scope disables submission.",
    file_set: "empty",
    settings: { max_seconds: 5, keep: "start", reset_trim: false },
  }),

  // 14. split_video
  defineScenario({
    id: "split_video/default_scenes",
    job_type: "split_video",
    description: "Splits all video extensions including MKV while skipping images, GIF, and audio.",
    file_set: "mixed",
    settings: { mode: "scenes", sensitivity: "medium", longest_seconds: 5, shortest_seconds: 1 },
  }),
  defineScenario({
    id: "split_video/interval_mode",
    job_type: "split_video",
    description: "Interval mode with explicit clip bounds.",
    file_set: "mixed",
    settings: { mode: "interval", interval_seconds: 4, shortest_seconds: 1, frame_rate: 24 },
  }),
  defineScenario({
    id: "split_video/inside_clips_folder",
    job_type: "split_video",
    description: "Refuses splitting inside a clips/ folder.",
    file_set: "no_audio",
    context: { folder_name: "clips" },
  }),
  defineScenario({
    id: "split_video/invalid_clip_length",
    job_type: "split_video",
    description: "Clip length below minimum reports a local validation problem.",
    file_set: "no_audio",
    settings: { mode: "scenes", longest_seconds: 0.2, shortest_seconds: 0 },
  }),
  defineScenario({
    id: "split_video/invalid_shortest_negative",
    job_type: "split_video",
    description: "Negative shortest clip length reports a local validation problem.",
    file_set: "no_audio",
    settings: { mode: "interval", interval_seconds: 5, shortest_seconds: -0.5 },
  }),
  defineScenario({
    id: "split_video/invalid_shortest_exceeds_length",
    job_type: "split_video",
    description: "Shortest clip longer than clip length reports a local validation problem.",
    file_set: "no_audio",
    settings: { mode: "scenes", longest_seconds: 3, shortest_seconds: 5 },
  }),
  defineScenario({
    id: "split_video/empty_scope",
    job_type: "split_video",
    description: "Empty scope disables submission.",
    file_set: "empty",
  }),

  // 15. watermark
  defineScenario({
    id: "watermark/default_text",
    job_type: "watermark",
    description: "Marks editable images, editable videos, and GIF; skips AVIF, MKV, and audio.",
    file_set: "mixed",
    settings: { text_enabled: true, text: "Sample Studio", image_enabled: false },
  }),
  defineScenario({
    id: "watermark/image_ready",
    job_type: "watermark",
    description: "Image-only watermark succeeds when a stored PNG is ready.",
    file_set: "mixed",
    settings: { text_enabled: false, text: "", image_enabled: true },
    context: { watermark_image_ready: true },
  }),
  defineScenario({
    id: "watermark/queued_after_active_job",
    job_type: "watermark",
    description: "Queued folder state switches primary button to Add to queue.",
    file_set: "no_audio",
    settings: { text_enabled: true, text: "Sample Studio", image_enabled: false },
    context: { queued_after: "Auto-caption" },
  }),
  defineScenario({
    id: "watermark/inside_watermarked_folder",
    job_type: "watermark",
    description: "Refuses watermarking inside a watermarked/ folder.",
    file_set: "no_audio",
    settings: { text_enabled: true, text: "Sample Studio", image_enabled: false },
    context: { folder_name: "watermarked" },
  }),
  defineScenario({
    id: "watermark/invalid_both_disabled",
    job_type: "watermark",
    description: "Disabling both text and image reports a local validation problem.",
    file_set: "no_audio",
    settings: { text_enabled: false, image_enabled: false },
  }),
  defineScenario({
    id: "watermark/invalid_empty_text",
    job_type: "watermark",
    description: "Blank watermark text when text is enabled reports a local validation problem.",
    file_set: "no_audio",
    settings: { text_enabled: true, text: "   ", image_enabled: false },
  }),
  defineScenario({
    id: "watermark/invalid_control_chars",
    job_type: "watermark",
    description: "Control characters in watermark text report a local validation problem.",
    file_set: "no_audio",
    settings: { text_enabled: true, text: "Sample\u0007Mark", image_enabled: false },
  }),
  defineScenario({
    id: "watermark/missing_png_image",
    job_type: "watermark",
    description: "Image watermark without an uploaded PNG reports a server problem.",
    file_set: "no_audio",
    settings: { text_enabled: false, image_enabled: true },
    context: { watermark_image_ready: false },
  }),
  defineScenario({
    id: "watermark/empty_scope",
    job_type: "watermark",
    description: "Empty scope disables submission.",
    file_set: "empty",
    settings: { text_enabled: true, text: "Sample Studio", image_enabled: false },
  }),

  // 16. strip_metadata
  defineScenario({
    id: "strip_metadata/default",
    job_type: "strip_metadata",
    description: "Irreversibly strips editable images and videos; skips GIF, AVIF, MKV, and audio.",
    file_set: "mixed",
  }),
  defineScenario({
    id: "strip_metadata/no_audio",
    job_type: "strip_metadata",
    description: "Omits audio legend entry when no audio files exist.",
    file_set: "no_audio",
  }),
  defineScenario({
    id: "strip_metadata/empty_scope",
    job_type: "strip_metadata",
    description: "Empty scope disables submission.",
    file_set: "empty",
  }),

  // 17. batch_rename (T3.5)
  defineScenario({
    id: "batch_rename/default_mixed",
    job_type: "batch_rename",
    description:
      "Renames all visual media sequentially and skips audio; destructive primary action.",
    file_set: "mixed",
    settings: { stem: "landscape", start_number: 1 },
  }),
  defineScenario({
    id: "batch_rename/order_and_four_digit_padding",
    job_type: "batch_rename",
    description: "Sorts by modified_at then case-insensitive name and widens padding at 1000.",
    file_set: "rename_order",
    settings: { stem: "alpine", start_number: 998 },
  }),
  defineScenario({
    id: "batch_rename/invalid_empty_stem",
    job_type: "batch_rename",
    description: "Whitespace-only stem reports a local validation problem.",
    file_set: "no_audio",
    settings: { stem: "   ", start_number: 1 },
  }),
  defineScenario({
    id: "batch_rename/invalid_stem_chars",
    job_type: "batch_rename",
    description: "Filename-disallowed character in stem reports a local validation problem.",
    file_set: "no_audio",
    settings: { stem: "bad:name", start_number: 1 },
  }),
  defineScenario({
    id: "batch_rename/invalid_stem_dotdot",
    job_type: "batch_rename",
    description: "Dot-dot stem reports a local validation problem.",
    file_set: "no_audio",
    settings: { stem: "..", start_number: 1 },
  }),
  defineScenario({
    id: "batch_rename/invalid_start_negative",
    job_type: "batch_rename",
    description: "Negative start number reports a local validation problem.",
    file_set: "no_audio",
    settings: { stem: "alpine", start_number: -1 },
  }),
  defineScenario({
    id: "batch_rename/invalid_start_non_integer",
    job_type: "batch_rename",
    description: "Fractional start number reports a local validation problem.",
    file_set: "no_audio",
    settings: { stem: "alpine", start_number: 1.5 },
  }),
  defineScenario({
    id: "batch_rename/empty_scope",
    job_type: "batch_rename",
    description: "Empty scope disables submission even with a valid stem.",
    file_set: "empty",
    settings: { stem: "alpine", start_number: 1 },
  }),

  // 18. comfy_run
  defineScenario({
    id: "comfy_run/edit_image_preset",
    job_type: "comfy_run",
    description: "Image preset loads images and GIF, holds waiting candidate, skips videos/audio.",
    file_set: "mixed",
    settings: { preset: "upscale_image", overwrite_candidates: false },
    context: { comfy_preset: "upscale_image", comfy_generating: false },
  }),
  defineScenario({
    id: "comfy_run/edit_image_overwrite_candidates",
    job_type: "comfy_run",
    description: "Overwrite candidates re-processes files that already have a staged candidate.",
    file_set: "mixed",
    settings: { preset: "upscale_image", overwrite_candidates: true },
    context: { comfy_preset: "upscale_image", comfy_generating: false },
  }),
  defineScenario({
    id: "comfy_run/edit_video_preset",
    job_type: "comfy_run",
    description: "Video preset loads videos and GIF, holds waiting candidate, skips images/audio.",
    file_set: "mixed",
    settings: { preset: "enhance_video", overwrite_candidates: false },
    context: { comfy_preset: "enhance_video", comfy_generating: false },
  }),
  defineScenario({
    id: "comfy_run/generate_mode",
    job_type: "comfy_run",
    description: "Generating preset ignores folder files and makes N new files.",
    file_set: "mixed",
    settings: {
      preset: "text_to_image",
      mode: "generate",
      prompt_text: "a quiet alpine valley",
      count: 4,
      name_prefix: "valley",
    },
    context: { comfy_preset: "text_to_image", comfy_generating: true },
  }),
  defineScenario({
    id: "comfy_run/generate_empty_folder_singular",
    job_type: "comfy_run",
    description: "Generating 1 file in an empty folder stays enabled with singular Make label.",
    file_set: "empty",
    settings: { preset: "text_to_image", mode: "generate", count: 1 },
    context: { comfy_preset: "text_to_image", comfy_generating: true },
  }),
  defineScenario({
    id: "comfy_run/embedded_generate",
    job_type: "comfy_run",
    description: "Embedded workflow generation needs no named preset.",
    file_set: "empty",
    settings: { preset: "", mode: "generate", count: 2 },
    context: { comfy_embedded: true, comfy_generating: true },
  }),
  defineScenario({
    id: "comfy_run/inside_staging_folder",
    job_type: "comfy_run",
    description: "Refuses running ComfyUI inside a staging/ folder.",
    file_set: "no_audio",
    settings: { preset: "upscale_image" },
    context: { folder_name: "staging", comfy_preset: "upscale_image" },
  }),
  defineScenario({
    id: "comfy_run/service_unreachable",
    job_type: "comfy_run",
    description: "Unreachable ComfyUI server reports a server problem.",
    file_set: "no_audio",
    settings: { preset: "upscale_image" },
    context: { comfy_ready: false, comfy_preset: "upscale_image" },
  }),
  defineScenario({
    id: "comfy_run/preset_missing",
    job_type: "comfy_run",
    description: "Deleted remembered preset reports a server problem.",
    file_set: "no_audio",
    settings: { preset: "removed_preset" },
    context: { comfy_preset_missing: true },
  }),
  defineScenario({
    id: "comfy_run/invalid_no_preset",
    job_type: "comfy_run",
    description: "Missing preset selection reports a local validation problem.",
    file_set: "no_audio",
    settings: { preset: "" },
  }),
  defineScenario({
    id: "comfy_run/invalid_seed",
    job_type: "comfy_run",
    description: "Negative seed string reports a local validation problem.",
    file_set: "no_audio",
    settings: { preset: "upscale_image", seed: "-5" },
    context: { comfy_preset: "upscale_image" },
  }),
  defineScenario({
    id: "comfy_run/invalid_custom_integer_input",
    job_type: "comfy_run",
    description: "Non-integer value for an integer preset input reports a local problem.",
    file_set: "no_audio",
    settings: { preset: "upscale_image", inputs: { Steps: "2.5" } },
    context: { comfy_preset: "upscale_image" },
  }),
  defineScenario({
    id: "comfy_run/invalid_custom_number_input",
    job_type: "comfy_run",
    description: "Non-numeric value for a numeric preset input reports a local problem.",
    file_set: "no_audio",
    settings: { preset: "upscale_image", inputs: { CFG: "abc" } },
    context: { comfy_preset: "upscale_image" },
  }),
  defineScenario({
    id: "comfy_run/invalid_caption_token_generating",
    job_type: "comfy_run",
    description: "Using {caption} in generate mode reports a local validation problem.",
    file_set: "no_audio",
    settings: { preset: "text_to_image", mode: "generate", prompt_text: "render {caption}" },
    context: { comfy_preset: "text_to_image", comfy_generating: true },
  }),
  defineScenario({
    id: "comfy_run/invalid_count_out_of_range",
    job_type: "comfy_run",
    description: "Generation count above 100 reports a local validation problem.",
    file_set: "no_audio",
    settings: { preset: "text_to_image", mode: "generate", count: 101 },
    context: { comfy_preset: "text_to_image", comfy_generating: true },
  }),
  defineScenario({
    id: "comfy_run/invalid_prefix_chars",
    job_type: "comfy_run",
    description: "Disallowed filename character in name prefix reports a local validation problem.",
    file_set: "no_audio",
    settings: { preset: "text_to_image", mode: "generate", count: 2, name_prefix: "bad/prefix" },
    context: { comfy_preset: "text_to_image", comfy_generating: true },
  }),
  defineScenario({
    id: "comfy_run/empty_scope_edit",
    job_type: "comfy_run",
    description: "Edit mode in an empty folder produces zero actions and disables submission.",
    file_set: "empty",
    settings: { preset: "upscale_image", overwrite_candidates: false },
    context: { comfy_preset: "upscale_image", comfy_generating: false },
  }),

  // 19. comfy_showcase
  defineScenario({
    id: "comfy_showcase/default_multi",
    job_type: "comfy_showcase",
    description: "2 LoRAs times 2 enabled items (with 1 disabled item) makes 4 files.",
    file_set: "mixed",
    settings: {
      preset: "portrait_lora",
      subject_loras: ["subject_000001000.safetensors", "subject_000002000.safetensors"],
      items: [
        showcaseItem("Dawn", "a mountain ridge at dawn", true),
        showcaseItem("Skipped", "disabled prompt", false),
        showcaseItem("Dusk", "a coastal harbor at dusk", true),
      ],
      make_sheet: true,
    },
    context: { comfy_preset: "portrait_lora" },
  }),
  defineScenario({
    id: "comfy_showcase/single_empty_folder",
    job_type: "comfy_showcase",
    description: "1 LoRA and 1 enabled item in an empty folder produces Make 1 file.",
    file_set: "empty",
    settings: {
      preset: "portrait_lora",
      subject_loras: ["subject_000001000.safetensors"],
      items: [showcaseItem("Solo", "a quiet alpine valley", true)],
      make_sheet: false,
    },
    context: { comfy_preset: "portrait_lora" },
  }),
  defineScenario({
    id: "comfy_showcase/inside_staging_folder",
    job_type: "comfy_showcase",
    description: "Refuses running LoRA showcase inside a staging/ folder.",
    file_set: "no_audio",
    settings: {
      preset: "portrait_lora",
      subject_loras: ["subject_000001000.safetensors"],
      items: [showcaseItem("Solo", "a quiet alpine valley", true)],
    },
    context: { folder_name: "staging", comfy_preset: "portrait_lora" },
  }),
  defineScenario({
    id: "comfy_showcase/service_unreachable",
    job_type: "comfy_showcase",
    description: "Unreachable ComfyUI server reports a server problem.",
    file_set: "no_audio",
    settings: {
      preset: "portrait_lora",
      subject_loras: ["subject_000001000.safetensors"],
      items: [showcaseItem("Solo", "a quiet alpine valley", true)],
    },
    context: { comfy_ready: false, comfy_preset: "portrait_lora" },
  }),
  defineScenario({
    id: "comfy_showcase/preset_missing",
    job_type: "comfy_showcase",
    description: "Missing remembered showcase preset reports a server problem.",
    file_set: "no_audio",
    settings: {
      preset: "removed_preset",
      subject_loras: ["subject_000001000.safetensors"],
      items: [showcaseItem("Solo", "a quiet alpine valley", true)],
    },
    context: { comfy_preset_missing: true },
  }),
  defineScenario({
    id: "comfy_showcase/invalid_no_preset",
    job_type: "comfy_showcase",
    description: "Empty preset reports a local validation problem.",
    file_set: "no_audio",
    settings: {
      preset: "",
      subject_loras: ["subject_000001000.safetensors"],
      items: [showcaseItem("Solo", "a quiet alpine valley", true)],
    },
  }),
  defineScenario({
    id: "comfy_showcase/invalid_no_loras",
    job_type: "comfy_showcase",
    description: "No selected LoRAs reports a local validation problem.",
    file_set: "no_audio",
    settings: {
      preset: "portrait_lora",
      subject_loras: [],
      items: [showcaseItem("Solo", "a quiet alpine valley", true)],
    },
    context: { comfy_preset: "portrait_lora" },
  }),
  defineScenario({
    id: "comfy_showcase/invalid_no_enabled_items",
    job_type: "comfy_showcase",
    description: "All items disabled reports a local validation problem.",
    file_set: "no_audio",
    settings: {
      preset: "portrait_lora",
      subject_loras: ["subject_000001000.safetensors"],
      items: [showcaseItem("Off", "a quiet alpine valley", false)],
    },
    context: { comfy_preset: "portrait_lora" },
  }),
  defineScenario({
    id: "comfy_showcase/invalid_over_200_generations",
    job_type: "comfy_showcase",
    description: "More than 200 total generations reports a local validation problem.",
    file_set: "no_audio",
    settings: {
      preset: "portrait_lora",
      subject_loras: Array.from({ length: 5 }, (_, i) => `subject_${i + 1}.safetensors`),
      items: Array.from({ length: 41 }, (_, i) => showcaseItem(`Item ${i + 1}`, "prompt", true)),
      make_sheet: false,
    },
    context: { comfy_preset: "portrait_lora" },
  }),
  defineScenario({
    id: "comfy_showcase/invalid_sheet_over_64_cells",
    job_type: "comfy_showcase",
    description: "Contact sheet exceeding 64 cells reports a local validation problem.",
    file_set: "no_audio",
    settings: {
      preset: "portrait_lora",
      subject_loras: Array.from({ length: 8 }, (_, i) => `subject_${i + 1}.safetensors`),
      items: Array.from({ length: 9 }, (_, i) => showcaseItem(`Item ${i + 1}`, "prompt", true)),
      make_sheet: true,
    },
    context: { comfy_preset: "portrait_lora" },
  }),
  defineScenario({
    id: "comfy_showcase/invalid_prefix_too_long",
    job_type: "comfy_showcase",
    description: "Name prefix longer than 80 characters reports a local validation problem.",
    file_set: "no_audio",
    settings: {
      preset: "portrait_lora",
      subject_loras: ["subject_000001000.safetensors"],
      items: [showcaseItem("Solo", "a quiet alpine valley", true)],
      name_prefix: "a".repeat(81),
    },
    context: { comfy_preset: "portrait_lora" },
  }),
];

function virtualFolderPath(folderName: string): string {
  return `/${folderName}`;
}

function virtualFilePath(folderName: string, fileName: string): string {
  return `${virtualFolderPath(folderName)}/${fileName}`;
}

function toGalleryItem(spec: GoldenFileSpec, folderName: string): GalleryItem {
  return {
    name: spec.name,
    path: virtualFilePath(folderName, spec.name),
    description: spec.description,
    has_description: spec.has_description,
    has_caption_file: spec.has_caption_file,
    issue_fixes: [...spec.issue_fixes],
    rule_findings: [...spec.rule_findings],
    has_issue_file: spec.has_issue_file,
    has_duplicate_file: spec.has_duplicate_file,
    quality_findings: [...spec.quality_findings],
    has_backup: spec.has_backup,
    has_candidate: spec.has_candidate,
    has_watermarked_copy: spec.has_watermarked_copy,
    caption_status: spec.caption_status,
    caption_extension: spec.caption_extension,
    caption_read_error: spec.caption_read_error,
    media_type: spec.media_type,
    width: spec.width,
    height: spec.height,
    duration: spec.duration,
    size: spec.size,
    modified_at: spec.modified_at,
  };
}

function buildDrafts(
  jobType: JobType,
  folderPath: string,
  items: readonly GalleryItem[],
  patch?: Record<string, unknown>,
): OperationDrafts {
  const base = createInitialJobDrafts(emptyAutomationSettings(folderPath), items);
  if (!patch) return base;
  return {
    ...base,
    [jobType]: {
      ...(base[jobType] as Record<string, unknown>),
      ...patch,
    },
  };
}

function buildValidationContext(
  ctx: GoldenContextInput,
  preview: GoldenPreviewInput | null,
): JobValidationContext {
  return {
    folderName: ctx.folder_name,
    syspromptReady: ctx.sysprompt_ready,
    rulesReady: ctx.rules_ready,
    hasCaptionBackup: ctx.has_caption_backup,
    visionReady: ctx.vision_ready,
    visionUnreachable: ctx.vision_unreachable,
    comfyReady: ctx.comfy_ready,
    comfyPreset: ctx.comfy_preset ? (COMFY_PRESETS[ctx.comfy_preset] ?? null) : null,
    comfyEmbedded: ctx.comfy_embedded,
    comfyGenerating: ctx.comfy_generating,
    comfyPresetMissing: ctx.comfy_preset_missing,
    watermarkImageReady: ctx.watermark_image_ready,
    replacePreviewError: preview?.replace_captions?.error ?? null,
    editingStep: ctx.editing_step,
  };
}

function buildPlanSources(
  folderName: string,
  ctx: GoldenContextInput,
  preview: GoldenPreviewInput | null,
): JobPlanSources {
  const folder = virtualFolderPath(folderName);
  const autoCaption = preview?.auto_caption
    ? {
        ...preview.auto_caption,
        outcomes: Object.fromEntries(
          Object.entries(preview.auto_caption.outcomes).map(([fileName, outcome]) => [
            virtualFilePath(folderName, fileName),
            outcome,
          ]),
        ),
      }
    : undefined;

  const replace = preview?.replace_captions
    ? {
        folder,
        total: preview.replace_captions.total,
        matched: preview.replace_captions.matched,
        matched_paths: preview.replace_captions.matched_files.map((name) =>
          virtualFilePath(folderName, name),
        ),
        samples: preview.replace_captions.samples,
        error: preview.replace_captions.error,
      }
    : undefined;

  const resize = preview?.resize
    ? {
        sources: Object.fromEntries(
          Object.entries(preview.resize.sources).map(([fileName, source]) => [
            virtualFilePath(folderName, fileName),
            source,
          ]),
        ),
      }
    : undefined;

  const restore = preview?.restore_captions
    ? {
        total: preview.restore_captions.total,
        changed: preview.restore_captions.changed,
        missing: preview.restore_captions.missing,
        unchanged: preview.restore_captions.unchanged,
        unchanged_paths: preview.restore_captions.unchanged_files.map((name) =>
          virtualFilePath(folderName, name),
        ),
        orphaned: preview.restore_captions.orphaned,
        updated_at: preview.restore_captions.updated_at,
        samples: preview.restore_captions.samples.map((sample) => ({
          name: sample.name,
          path: virtualFilePath(folderName, sample.file),
          current: sample.current,
          backup: sample.backup,
          error: sample.error,
        })),
      }
    : undefined;

  return {
    autoCaption,
    replace,
    resize,
    restore,
    loading: preview?.loading ?? false,
    comfyPreset: ctx.comfy_preset ? (COMFY_PRESETS[ctx.comfy_preset] ?? null) : null,
    comfyGenerates: ctx.comfy_generating,
  };
}

function validateScenarioDraft(
  jobType: JobType,
  drafts: OperationDrafts,
  ctx: JobValidationContext,
): string | null {
  if (jobType === "trim_video") {
    return trimVideoOperation.problem(drafts.trim_video, { editingStep: ctx.editingStep });
  }
  return validateJobDraft(jobType, drafts, ctx);
}

/** Rebuilds a server `OperationPlan` wire payload (legend sent once) from a golden scenario. */
function goldenServerPlan(expected: GoldenScenarioExpected): OperationPlan {
  const activeByFile = new Set(expected.active_files);
  const legendByDetail = new Map(expected.legend.map((entry) => [entry.label, entry]));
  const legend = expected.legend.map((entry) => ({
    ...entry,
    active: expected.ticks.some((tick) => tick.detail === entry.label && tick.active),
  }));
  const files = expected.ticks.map((tick) => {
    const matched = legendByDetail.get(tick.detail);
    return {
      name: tick.name,
      effect: matched?.key ?? (activeByFile.has(tick.name) ? "write" : "skip"),
      text: matched ? null : tick.detail,
    };
  });
  return {
    problem: expected.problems.find((entry) => entry.source === "server")?.message ?? null,
    files,
    legend,
    action_count: expected.action_count,
    makes: expected.makes,
    generates: expected.generates,
    verb: expected.verb,
    note: expected.note,
  };
}

/**
 * Classifies a validation message as "local" (form-only) or "server" (folder/files/service).
 * A healthy server context strips every server check; any remaining error is local.
 */
function classifyProblemSource(
  jobType: JobType,
  drafts: OperationDrafts,
  ctx: JobValidationContext,
  message: string,
): ProblemSource {
  const healthyServerCtx: JobValidationContext = {
    ...ctx,
    folderName: "dataset",
    syspromptReady: true,
    rulesReady: true,
    hasCaptionBackup: true,
    visionReady: true,
    visionUnreachable: false,
    comfyReady: true,
    comfyPresetMissing: false,
    watermarkImageReady: true,
    replacePreviewError: null,
    editingStep: true,
  };
  return validateScenarioDraft(jobType, drafts, healthyServerCtx) === message ? "local" : "server";
}

function pluralFiles(count: number): string {
  return `${formatCount(count)} ${count === 1 ? "file" : "files"}`;
}

function evaluateScenario(
  spec: ScenarioSpec,
  storedById: ReadonlyMap<string, GoldenScenario>,
): GoldenScenario {
  const ctx: GoldenContextInput = { ...BASE_CONTEXT, ...spec.context };
  const folderPath = virtualFolderPath(ctx.folder_name);
  const fileIds = FILE_SETS[spec.file_set];
  if (!fileIds) {
    throw new Error(`Unknown file_set "${spec.file_set}" in scenario "${spec.id}"`);
  }
  const items = fileIds.map((id) => {
    const file = FILES[id];
    if (!file) throw new Error(`Unknown file id "${id}" in file_set "${spec.file_set}"`);
    return toGalleryItem(file, ctx.folder_name);
  });

  const drafts = buildDrafts(spec.job_type, folderPath, items, spec.settings);
  const preview = spec.preview ?? null;
  const validationCtx = buildValidationContext(ctx, preview);
  const validationError = validateScenarioDraft(spec.job_type, drafts, validationCtx);
  const problems: GoldenProblem[] = validationError
    ? [
        {
          source: classifyProblemSource(spec.job_type, drafts, validationCtx, validationError),
          message: validationError,
        },
      ]
    : [];

  // `trim_video` is planned on the server (verified in Python test_trim_video.py); the frontend
  // verifies local validation and adaptation of the server's `OperationPlan` wire payload.
  const storedScenario = storedById.get(spec.id);
  const plan =
    spec.job_type === "trim_video" && storedScenario
      ? operationPlanToOutcomePlan(goldenServerPlan(storedScenario.expected), items, false)
      : planJob(
          spec.job_type as Exclude<JobType, "trim_video">,
          items,
          drafts,
          buildPlanSources(ctx.folder_name, ctx, preview),
        );
  const ticks: GoldenTick[] = items.map((item, index) => {
    const tick = plan.tick(item, index);
    return {
      name: tick.name ?? item.name,
      tone: tick.tone as LegendTone,
      active: tick.height === 0.95,
      height: tick.height,
      detail: tick.detail ?? "",
    };
  });

  const meta = JOB_SHEET_META[spec.job_type];
  const allowRestoreOnError =
    spec.job_type === "restore_captions" &&
    ctx.has_caption_backup &&
    (ctx.restore_preview_state === "pending" || ctx.restore_preview_state === "error");
  const canSubmit = validationError === null && (plan.actionCount > 0 || allowRestoreOnError);
  const primaryLabel = ctx.queued_after
    ? "Add to queue"
    : plan.generates
      ? `Make ${pluralFiles(plan.makes)}`
      : allowRestoreOnError
        ? "Restore captions"
        : (plan.verb ?? `Run on ${pluralFiles(plan.actionCount)}`);
  const footerSummary =
    validationError !== null
      ? null
      : plan.actionCount > 0 || allowRestoreOnError
        ? ctx.queued_after
          ? `Queues ${ctx.queued_after}`
          : plan.makes > 0
            ? `Creates ${pluralFiles(plan.makes)}`
            : `Ready for ${pluralFiles(plan.actionCount)}`
        : "Nothing to do for these files.";

  const expected: GoldenScenarioExpected = {
    problems,
    ticks,
    legend: plan.legend.map((entry) => ({
      key: entry.key,
      tone: entry.tone,
      label: entry.label,
      count: entry.count,
    })),
    action_count: plan.actionCount,
    makes: plan.makes,
    generates: Boolean(plan.generates),
    active_files: plan.activeItems.map((item) => item.name),
    verb: plan.verb ?? null,
    note: plan.note ?? null,
    loading: Boolean(plan.loading),
    undo_kind: meta.undoKind,
    undo_note: undoKindNote(meta.undoKind),
    primary_button: {
      label: primaryLabel,
      enabled: canSubmit,
      destructive: meta.undoKind === "irreversible",
    },
    footer_summary: footerSummary,
  };

  if (spec.job_type === "batch_rename" && validationError === null) {
    const ordered = renamePreviewOrder(items);
    const { stem, start_number } = drafts.batch_rename;
    expected.rename_preview = ordered.map((item, index) => ({
      source: item.name,
      target: formatRenameTarget(stem, start_number, index, ordered.length, item.name),
    }));
  }

  // Record the exact resolved settings for this job type so Python can replay every field.
  const recordedSettings = { ...(drafts[spec.job_type] as Record<string, unknown>) };
  if (spec.job_type === "comfy_run") {
    recordedSettings.inputs = { ...drafts.comfy_run.inputs };
  }

  return {
    id: spec.id,
    job_type: spec.job_type,
    description: spec.description,
    input: {
      file_set: spec.file_set,
      settings: recordedSettings,
      context: ctx,
      preview,
    },
    expected,
  };
}

function loadStoredGolden(): { raw: string; doc: GoldenJobPlansDocument } {
  const raw = readFileSync(GOLDEN_PATH, "utf8").replace(/\r\n/g, "\n");
  return { raw, doc: JSON.parse(raw) as GoldenJobPlansDocument };
}

function buildGoldenDocument(stored: GoldenJobPlansDocument): GoldenJobPlansDocument {
  const storedById = new Map(stored.scenarios.map((scenario) => [scenario.id, scenario]));
  return {
    schema_version: 1,
    description:
      "Golden job sheet plans for all 19 DataForge job types, shared by TypeScript and Python.",
    files: FILES,
    file_sets: FILE_SETS,
    comfy_presets: COMFY_PRESETS,
    scenarios: SCENARIO_SPECS.map((spec) => evaluateScenario(spec, storedById)),
  };
}

function serializeCanonical(doc: GoldenJobPlansDocument): string {
  return `${JSON.stringify(doc, null, 2)}\n`;
}

describe("golden job plans", () => {
  const storedGolden = loadStoredGolden();
  const computed = buildGoldenDocument(storedGolden.doc);
  const computedJson = serializeCanonical(computed);

  it("covers all 19 job types with unique scenario ids", () => {
    const covered = new Set(computed.scenarios.map((scenario) => scenario.job_type));
    expect(Array.from(covered).sort()).toEqual([...JOB_TYPES].sort());

    const ids = computed.scenarios.map((scenario) => scenario.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("contains zero machine-specific paths or drive letters", () => {
    expect(computedJson).not.toMatch(/[A-Za-z]:\\\\/);
    expect(computedJson).not.toMatch(/\/Users\/|\/home\/|Documents\\\\DataForge/i);
  });

  it("marks every validation problem accurately as local or server", () => {
    const localProblems = computed.scenarios.flatMap((s) =>
      s.expected.problems.filter((p) => p.source === "local"),
    );
    const serverProblems = computed.scenarios.flatMap((s) =>
      s.expected.problems.filter((p) => p.source === "server"),
    );
    expect(localProblems.length).toBeGreaterThan(25);
    expect(serverProblems.length).toBeGreaterThan(15);

    // Every local problem fires under a healthy server context; every server problem clears.
    for (const spec of SCENARIO_SPECS) {
      const ctx: GoldenContextInput = { ...BASE_CONTEXT, ...spec.context };
      const folderPath = virtualFolderPath(ctx.folder_name);
      const items = FILE_SETS[spec.file_set].map((id) => toGalleryItem(FILES[id], ctx.folder_name));
      const drafts = buildDrafts(spec.job_type, folderPath, items, spec.settings);
      const validationCtx = buildValidationContext(ctx, spec.preview ?? null);
      const actualError = validateScenarioDraft(spec.job_type, drafts, validationCtx);
      const scenario = computed.scenarios.find((entry) => entry.id === spec.id);
      expect(scenario).toBeDefined();
      const recorded = scenario?.expected.problems ?? [];
      expect(recorded.map((entry) => entry.message)).toEqual(
        actualError === null ? [] : [actualError],
      );
    }
  });

  it("matches backend/testdata/golden_job_plans.json exactly", () => {
    if (process.env.UPDATE_GOLDEN === "1") {
      mkdirSync(path.dirname(GOLDEN_PATH), { recursive: true });
      writeFileSync(GOLDEN_PATH, computedJson, "utf8");
    }

    expect(computed).toEqual(storedGolden.doc);
    expect(computedJson).toBe(storedGolden.raw);
  });

  it("agrees with the live JobSheet component on primary button and footer states", async () => {
    const checkRendered = async (scenarioId: string, overrides: Partial<JobSheetProps> = {}) => {
      const scenario = computed.scenarios.find((entry) => entry.id === scenarioId);
      if (!scenario) throw new Error(`Missing scenario ${scenarioId}`);
      const { fetchMock } = installMockBackend();
      let planCalls = 0;
      if (scenario.job_type === "trim_video") {
        const baseFetch = fetchMock.getMockImplementation();
        const serverPlan = goldenServerPlan(scenario.expected);
        vi.stubGlobal(
          "fetch",
          vi.fn<typeof fetch>(async (input, init) => {
            const url = new URL(
              typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
              "http://localhost",
            );
            if (url.pathname === "/api/operations/trim_video/plan") {
              planCalls += 1;
              return new Response(JSON.stringify(serverPlan), {
                status: 200,
                headers: { "Content-Type": "application/json" },
              });
            }
            return baseFetch ? baseFetch(input, init) : new Response("Not found", { status: 404 });
          }),
        );
      }

      const folderPath = virtualFolderPath(scenario.input.context.folder_name);
      const items = FILE_SETS[scenario.input.file_set].map((id) =>
        toGalleryItem(FILES[id], scenario.input.context.folder_name),
      );
      const settings = emptyAutomationSettings(folderPath);
      const { unmount } = renderWithQueryClient(
        createElement(JobSheet, {
          folderPath,
          folderLabel: scenario.input.context.folder_name,
          folderItems: items,
          viewItems: items,
          selectedItems: [],
          initialJob: scenario.job_type,
          initialSettings: scenario.input.settings,
          settings,
          syspromptApplies: scenario.input.context.sysprompt_ready,
          hasCaptionBackup: scenario.input.context.has_caption_backup,
          queuedAfter: scenario.input.context.queued_after ?? undefined,
          startingJobType: null,
          estimate: () => null,
          onStartJob: async () => true,
          onClose: () => {},
          ...overrides,
        }),
      );

      const dialog = screen.getByRole("dialog");
      const expectedFooterText =
        scenario.expected.problems[0]?.message ?? scenario.expected.footer_summary ?? "";
      await waitFor(() => {
        const button = within(dialog).getByRole("button", {
          name: scenario.expected.primary_button.label,
        });
        expect((button as HTMLButtonElement).disabled).toBe(
          !scenario.expected.primary_button.enabled,
        );
        expect(button.classList.contains("button--danger-solid")).toBe(
          scenario.expected.primary_button.destructive,
        );
        expect(within(dialog).getByText(expectedFooterText)).toBeInTheDocument();
      });
      const expectedPlanCalls =
        scenario.job_type === "trim_video" &&
        !scenario.expected.problems.some((problem) => problem.source === "local")
          ? 1
          : 0;
      expect(planCalls).toBe(expectedPlanCalls);
      unmount();
    };

    await checkRendered("trim_video/default_5s_mixed");
    await checkRendered("trim_video/long_limit_nothing_to_do");
    await checkRendered("set_captions/clear_single_caption");
    await checkRendered("watermark/queued_after_active_job");
    await checkRendered("strip_metadata/default");
    await checkRendered("batch_rename/default_mixed");
    await checkRendered("batch_rename/invalid_empty_stem");
    await checkRendered("find_duplicates/empty_scope");
  });

  it("refuses out-of-range trim_video settings locally before requesting a server plan", () => {
    const scenario = computed.scenarios.find(
      (entry) => entry.id === "trim_video/invalid_max_too_low",
    );
    if (!scenario) throw new Error("Missing trim_video/invalid_max_too_low");
    const { fetchMock } = installMockBackend();
    const baseFetch = fetchMock.getMockImplementation();
    let planCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input, init) => {
        const url = new URL(
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
          "http://localhost",
        );
        if (url.pathname === "/api/operations/trim_video/plan") {
          planCalls += 1;
        }
        return baseFetch ? baseFetch(input, init) : new Response("Not found", { status: 404 });
      }),
    );

    const folderPath = virtualFolderPath(scenario.input.context.folder_name);
    const items = FILE_SETS[scenario.input.file_set].map((id) =>
      toGalleryItem(FILES[id], scenario.input.context.folder_name),
    );
    renderWithQueryClient(
      createElement(JobSheet, {
        folderPath,
        folderLabel: scenario.input.context.folder_name,
        folderItems: items,
        viewItems: items,
        selectedItems: [],
        initialJob: "trim_video",
        initialSettings: scenario.input.settings,
        settings: emptyAutomationSettings(folderPath),
        syspromptApplies: true,
        hasCaptionBackup: true,
        startingJobType: null,
        estimate: () => null,
        onStartJob: async () => true,
        onClose: () => {},
      }),
    );

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(scenario.expected.problems[0].message)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: /^Run on/ })).toBeDisabled();
    expect(planCalls).toBe(0);
  });
});
