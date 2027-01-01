import { vi } from "vite-plus/test";
import { fitScale, fittedSize } from "@/entities/edit/sizeFit";
import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import { clearFolderScrollMemory } from "@/entities/folder/folderScrollMemory";
import {
  CLIPS_DIR_NAME,
  COMFY_CAPTION_TOKEN,
  DEFAULT_STARRED_SORT,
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
  STARRED_VIEW_KEY,
  VIDEO_EDIT_EXTENSIONS,
  VIDEO_EXTENSIONS,
  WEBP_EXTENSION,
} from "@/shared/constants";
import type {
  AppSettingKey,
  AppSettingsResponse,
  CaptionFormat,
  CaptionReplaceMode,
  CaptionBackupCompareResponse,
  CaptionBackupDiffResponse,
  CaptionBackupSummaryResponse,
  CaptionSaveResponse,
  ComfyPresetSummary,
  ComfyShowcaseItem,
  EditCaptionsPreviewResponse,
  FolderChangesResponse,
  GalleryItem,
  Job,
  JobFileResult,
  FolderResponse,
  InstructionFileResponse,
  DuplicateGroup,
  ExternalJob,
  NotificationRecord,
  OperationCatalogEntry,
  OperationId,
  OperationPlan,
  OperationRequest,
  PlanLegendEntry,
  PlanTone,
  ResizeMode,
  ResizeSource,
  SizeFit,
  StarFailure,
  StarState,
  StarUpdateRequest,
  StudioProjectDocument,
  StudioProjectSaveRequest,
  StudioRender,
  StudioRenderRequest,
  StudioTextRequest,
  StudioTakesResponse,
  Thinking,
  VideoProjectSummary,
  Workflow,
} from "@/shared/types";
import type { InstructionKind } from "@/entities/caption/folderInstructions";
import {
  appSettings,
  emptyFolder,
  HOME_SYSPROMPT,
  homeFolder,
  mediaItem,
  systemPerformance,
  vacationFolder,
} from "./fixtures";
import { instructionFile } from "./instructionFixtures";

// The fixture folder's tests are written in name order; the server's default is newest first.
const FIXTURE_SORT = "name-asc";

const MINIMAL_PNG = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0,
  0, 31, 21, 196, 137, 0, 0, 0, 10, 73, 68, 65, 84, 120, 156, 99, 0, 1, 0, 0, 5, 0, 1, 13, 10, 46,
  180, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
]);

export const MOCK_CAPTION_RULES_TEMPLATE = "repeated_phrases: 4\n";

export interface MockBackendOptions {
  failFolder?: boolean;
  folderDelayMs?: number;
  folderByPath?: Record<string, FolderResponse | undefined>;
  /** Backed-up caption text keyed by media path; anything absent has no backup. */
  captionBackups?: Record<string, string>;
  captionBackupMeta?: Record<
    string,
    { currentUnreadable?: boolean; backupUnreadable?: boolean; extension?: ".txt" | ".json" }
  >;
  /** What the resize preview answers, keyed by media path; empty unless a test edits files. */
  resizeSources?: Record<string, ResizeSource>;
  /** What the loaded model's chat template offers; unknown unless a test needs a model. */
  thinkingChoices?: Thinking[];
  /** Job records the jobs endpoints serve; empty unless a test needs history. */
  jobs?: Job[];
  /** External training runs served by /api/external/jobs; empty unless a test needs them. */
  externalJobs?: ExternalJob[];
  /** Per-file results keyed by job id. */
  jobResults?: Record<string, JobFileResult[]>;
  /** LoRA names as ComfyUI lists them; two numbered saves of one run when absent. */
  comfyLoras?: string[];
  /** Favorite folder paths; the home folder alone when absent. */
  folderFavorites?: string[];
  /** Duplicate groups the resolver is served; none unless a test needs them. */
  duplicateGroups?: DuplicateGroup[];
  /** Video editor drafts keyed by folder path; none unless a test needs them. */
  videoProjects?: Record<string, VideoProjectSummary[]>;
  /** Studio projects on disk; saving and deleting change what is listed after. */
  studioProjects?: StudioProjectDocument[];
  /** What their prompts were rendered to, by the project's path; nothing yet when absent. */
  studioTakes?: Record<string, Partial<StudioTakesResponse>>;
  /** Paths of related files a delete of the keyed media path reports as left behind. */
  retainedOnDelete?: Record<string, string[]>;
  /** Deletes go to a trash, as on Windows: they report what they recycled and can be restored. */
  recycleOnDelete?: boolean;
  /** Saved workflows; none unless a test needs them. */
  workflows?: Workflow[];
  /** The notification feed; empty unless a test needs history. */
  notifications?: NotificationRecord[];
  /** Frame counts keyed by media path; absent, a WebP is a still and anything else has 24. */
  animationFrames?: Record<string, number>;
  /** When true, vision health checks and vision operation plans report the server offline. */
  visionUnreachable?: boolean;
  /** Served model reported by `/api/system/vision-llm`; defaults to `"qwen38"` when reachable. */
  visionServedModel?: string | null;
  /** Whether the vision server reports a loaded model; defaults to `!visionUnreachable`. */
  visionLoaded?: boolean;
  /** Detail message returned by `/api/system/vision-llm`. */
  visionDetail?: string | null;
  /** Dry-run samples returned by `POST /api/operations/edit_captions/sample`. */
  editSamples?: EditCaptionsPreviewResponse["samples"];
  /** When true, ComfyUI preset checks and plans report ComfyUI offline. */
  comfyUnreachable?: boolean;
  /** ComfyUI presets returned by `/api/automation/comfy-process/presets` and used by `/plan`. */
  comfyPresets?: ComfyPresetSummary[];
  /** Whether a watermark PNG is already uploaded on the server. */
  watermarkImageAvailable?: boolean;
}

const NATIVE_OPERATION_IDS: ReadonlySet<OperationId> = new Set<OperationId>([
  "auto_caption",
  "set_captions",
  "replace_captions",
  "edit_captions",
  "verify_captions",
  "check_caption_rules",
  "find_duplicates",
  "check_quality",
  "auto_adjust",
  "resize",
  "trim_video",
  "split_video",
  "watermark",
  "batch_rename",
  "strip_metadata",
  "backup_captions",
  "restore_captions",
  "comfy_run",
  "comfy_showcase",
]);

const MOCK_EDITABLE_EXTS = [...IMAGE_EDIT_EXTENSIONS, ...VIDEO_EDIT_EXTENSIONS];
const MOCK_WATERMARK_EXTS = [...MOCK_EDITABLE_EXTS, GIF_EXTENSION];
const MOCK_TRAINER_IMAGE_EXTS = [".jpg", ".jpeg", ".png", ".webp"] as const;

function mockHasExt(name: string, extensions: readonly string[]): boolean {
  const lower = name.toLowerCase();
  return extensions.some((ext) => lower.endsWith(ext));
}

function mockSameFit(a: SizeFit, b: SizeFit): boolean {
  return a.megapixels === b.megapixels && a.multiple === b.multiple && a.mode === b.mode;
}

function mockValidatePrefix(prefix: string): string | null {
  const trimmed = prefix.trim();
  if (!trimmed) return null;
  if (trimmed.length > MAX_COMFY_GENERATE_PREFIX_LENGTH) {
    return `The prefix can be at most ${MAX_COMFY_GENERATE_PREFIX_LENGTH} characters.`;
  }
  if (
    /[<>:"/\\|?*]/.test(trimmed) ||
    mockHasControlChars(trimmed) ||
    trimmed.startsWith(".") ||
    trimmed.endsWith(".")
  ) {
    return 'The prefix cannot contain < > : " / \\ | ? * or start/end with a dot.';
  }
  return null;
}

const MOCK_OPERATION_CATALOG: readonly OperationCatalogEntry[] = [
  {
    id: "auto_caption",
    label: "Auto-caption",
    undo_kind: "undo",
    undo_note: "Can be undone from Activity",
    needs: "vision",
    step_eligible: true,
    step_last: false,
    sample_mode: "none",
  },
  {
    id: "set_captions",
    label: "Set captions",
    undo_kind: "undo",
    undo_note: "Can be undone from Activity",
    needs: null,
    step_eligible: true,
    step_last: false,
    sample_mode: "none",
  },
  {
    id: "replace_captions",
    label: "Find & replace",
    undo_kind: "undo",
    undo_note: "Can be undone from Activity",
    needs: null,
    step_eligible: true,
    step_last: false,
    sample_mode: "preview",
  },
  {
    id: "edit_captions",
    label: "Edit captions",
    undo_kind: "undo",
    undo_note: "Can be undone from Activity",
    needs: "vision",
    step_eligible: true,
    step_last: false,
    sample_mode: "manual",
  },
  {
    id: "check_caption_rules",
    label: "Lint captions",
    undo_kind: "none",
    undo_note: "Captions and media stay as they are",
    needs: null,
    step_eligible: true,
    step_last: false,
    sample_mode: "none",
  },
  {
    id: "verify_captions",
    label: "Verify captions",
    undo_kind: "none",
    undo_note: "Captions and media stay as they are",
    needs: "vision",
    step_eligible: true,
    step_last: false,
    sample_mode: "none",
  },
  {
    id: "find_duplicates",
    label: "Find duplicates",
    undo_kind: "none",
    undo_note: "Captions and media stay as they are",
    needs: null,
    step_eligible: true,
    step_last: false,
    sample_mode: "none",
  },
  {
    id: "check_quality",
    label: "Check quality",
    undo_kind: "none",
    undo_note: "Captions and media stay as they are",
    needs: null,
    step_eligible: true,
    step_last: false,
    sample_mode: "none",
  },
  {
    id: "auto_adjust",
    label: "Auto-adjust",
    undo_kind: "originals",
    undo_note: "Originals are kept",
    needs: null,
    step_eligible: true,
    step_last: false,
    sample_mode: "none",
  },
  {
    id: "resize",
    label: "Resize",
    undo_kind: "originals",
    undo_note: "Originals are kept",
    needs: null,
    step_eligible: true,
    step_last: false,
    sample_mode: "preview",
  },
  {
    id: "trim_video",
    label: "Trim to length",
    undo_kind: "originals",
    undo_note: "Originals are kept",
    needs: null,
    step_eligible: true,
    step_last: false,
    sample_mode: "none",
  },
  {
    id: "split_video",
    label: "Split into clips",
    undo_kind: "none",
    undo_note: "Captions and media stay as they are",
    needs: null,
    step_eligible: true,
    step_last: false,
    sample_mode: "none",
  },
  {
    id: "watermark",
    label: "Watermark",
    undo_kind: "none",
    undo_note: "Captions and media stay as they are",
    needs: null,
    step_eligible: true,
    step_last: false,
    sample_mode: "none",
  },
  {
    id: "batch_rename",
    label: "Rename",
    undo_kind: "irreversible",
    undo_note: "Cannot be undone",
    needs: null,
    step_eligible: true,
    step_last: true,
    sample_mode: "none",
  },
  {
    id: "strip_metadata",
    label: "Strip metadata",
    undo_kind: "irreversible",
    undo_note: "Cannot be undone",
    needs: null,
    step_eligible: true,
    step_last: false,
    sample_mode: "none",
  },
  {
    id: "backup_captions",
    label: "Backup captions",
    undo_kind: "none",
    undo_note: "Captions and media stay as they are",
    needs: null,
    step_eligible: true,
    step_last: false,
    sample_mode: "none",
  },
  {
    id: "restore_captions",
    label: "Restore captions",
    undo_kind: "undo",
    undo_note: "Can be undone from Activity",
    needs: null,
    step_eligible: true,
    step_last: false,
    sample_mode: "none",
  },
  {
    id: "comfy_run",
    label: "Run ComfyUI workflow",
    undo_kind: "none",
    undo_note: "Captions and media stay as they are",
    needs: "comfy",
    step_eligible: true,
    step_last: false,
    sample_mode: "none",
  },
  {
    id: "comfy_showcase",
    label: "LoRA showcase",
    undo_kind: "none",
    undo_note: "Captions and media stay as they are",
    needs: "comfy",
    step_eligible: false,
    step_last: false,
    sample_mode: "none",
  },
];

interface MockOutcomeSpec {
  key: string;
  tone: PlanTone;
  label: string;
  active?: boolean;
  rare?: boolean;
}

function mockStemKey(name: string): string {
  const dot = name.lastIndexOf(".");
  return (dot > 0 ? name.slice(0, dot) : name).toLowerCase();
}

function syntheticGalleryItem(filePath: string, folderPath: string): GalleryItem {
  const name = folderLeafName(filePath);
  const lower = name.toLowerCase();
  const mediaType: GalleryItem["file"]["media_type"] = /\.(wav|mp3|flac|ogg|m4a|aac)$/.test(lower)
    ? "audio"
    : /\.(mp4|mov|mkv|webm|m4v|avi)$/.test(lower)
      ? "video"
      : lower.endsWith(".gif")
        ? "gif"
        : "image";
  return mediaItem(name, folderPath, {
    file: {
      path: filePath,
      media_type: mediaType,
      width: mediaType === "audio" ? null : 1024,
      height: mediaType === "audio" ? null : 1024,
      duration: mediaType === "video" || mediaType === "audio" ? 8 : null,
    },
  });
}

function mockHasControlChars(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

function buildMockOperationPlan(
  items: readonly GalleryItem[],
  outcomes: readonly MockOutcomeSpec[],
  classify: (item: GalleryItem) => string,
  opts: {
    problem?: string | null;
    verb?: string | null;
    note?: string | null;
    sharedStem?: boolean;
    deduplicateLegend?: boolean;
  } = {},
): OperationPlan {
  const audioOutcome: MockOutcomeSpec = {
    key: "audio",
    tone: "dim",
    label: "Skip, audio",
    active: false,
    rare: true,
  };
  const allOutcomes = [...outcomes, audioOutcome];
  const byKey = new Map(allOutcomes.map((entry) => [entry.key, entry]));
  const fileCounts = new Map<string, number>(allOutcomes.map((entry) => [entry.key, 0]));
  const stemCounts = new Map<string, number>(allOutcomes.map((entry) => [entry.key, 0]));
  const seenStems = new Set<string>();
  const files: OperationPlan["files"] = [];
  let actionCount = 0;

  for (const item of items) {
    const isAudio = item.file.media_type === "audio" || item.file.media_type === "model";
    const key = isAudio ? "audio" : classify(item);
    files.push({ name: item.file.name, effect: key, text: null });
    fileCounts.set(key, (fileCounts.get(key) ?? 0) + 1);
    const active = Boolean(byKey.get(key)?.active);
    if (isAudio) {
      stemCounts.set("audio", (stemCounts.get("audio") ?? 0) + 1);
    } else if (opts.sharedStem) {
      const stem = mockStemKey(item.file.name);
      if (!seenStems.has(stem)) {
        seenStems.add(stem);
        stemCounts.set(key, (stemCounts.get(key) ?? 0) + 1);
        if (active) actionCount += 1;
      }
    } else if (active) {
      actionCount += 1;
    }
  }

  const legendCounts =
    opts.sharedStem && opts.deduplicateLegend !== false ? stemCounts : fileCounts;
  const legend: PlanLegendEntry[] = allOutcomes
    .map((entry) => ({
      key: entry.key,
      tone: entry.tone,
      label: entry.label,
      count: legendCounts.get(entry.key) ?? 0,
      active: Boolean(entry.active),
      rare: entry.rare,
    }))
    .filter((entry) => entry.count > 0 || !entry.rare)
    .map(({ rare: _rare, ...entry }) => entry);

  return {
    problem: opts.problem ?? null,
    files,
    legend,
    action_count: actionCount,
    makes: 0,
    generates: false,
    verb: opts.verb ?? null,
    note: opts.note ?? null,
  };
}

function mockIdeogramDescription(text: string): string | null {
  if (!text.trimStart().startsWith("{")) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (!("high_level_description" in record)) return null;
    return typeof record.high_level_description === "string"
      ? record.high_level_description.trim()
      : "";
  } catch {
    return null;
  }
}

function buildMockReplacer(settings: {
  mode?: CaptionReplaceMode;
  search?: string;
  replacement?: string;
  use_regex?: boolean;
  case_sensitive?: boolean;
}): { apply: ((text: string) => string | null) | null; error: string | null } {
  const mode = settings.mode ?? "replace";
  const search = settings.search ?? "";
  const replacement = settings.replacement ?? "";
  const useRegex = Boolean(settings.use_regex);
  const caseSensitive = Boolean(settings.case_sensitive);

  if (mode === "replace" && !search) {
    return { apply: null, error: "Enter something to search for." };
  }
  if (mode !== "replace" && !replacement.trim()) {
    return { apply: null, error: "Enter the text to add." };
  }

  if (mode === "prepend") {
    return {
      error: null,
      apply: (text) => {
        const starts = caseSensitive
          ? text.startsWith(replacement)
          : text.toLowerCase().startsWith(replacement.toLowerCase());
        return starts ? null : `${replacement}${text}`;
      },
    };
  }
  if (mode === "append") {
    return {
      error: null,
      apply: (text) => {
        const ends = caseSensitive
          ? text.endsWith(replacement)
          : text.toLowerCase().endsWith(replacement.toLowerCase());
        return ends ? null : `${text}${replacement}`;
      },
    };
  }

  if (useRegex) {
    let regex: RegExp;
    try {
      regex = new RegExp(search, caseSensitive ? "gm" : "gim");
    } catch (err) {
      return {
        apply: null,
        error: `Invalid regular expression: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
    return {
      error: null,
      apply: (text) => {
        const next = text.replace(regex, replacement);
        return next === text ? null : next;
      },
    };
  }

  const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const literal = new RegExp(escaped, caseSensitive ? "g" : "gi");
  return {
    error: null,
    apply: (text) => {
      const next = text.replace(literal, () => replacement);
      return next === text ? null : next;
    },
  };
}

function normalizeFolderKey(path: string | null | undefined): string | undefined {
  if (!path) return undefined;
  return path.replace(/\//g, "\\");
}

const FOLDER_NOT_FOUND_BODY = { detail: "Folder not found", code: "folder_not_found" };

let mockRevision = 0;

/** Rises across tests too, like the server's clock-based revisions. */
function nextMockRevision(): number {
  mockRevision += 1;
  return mockRevision;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function cloneFolder(data: FolderResponse): FolderResponse {
  return structuredClone(data);
}

function folderLeafName(path: string): string {
  const trimmed = path.replace(/[/\\]+$/, "");
  const parts = trimmed.split(/[/\\]/);
  return parts[parts.length - 1] || trimmed || path;
}

function createMockJob(folderPath: string, jobType: Job["job_type"]): Job {
  const now = new Date().toISOString();
  return {
    undoable: false,
    finished_cleanly: false,
    generates: false,
    id: `job-${jobType}-${folderPath}`,
    folder: folderPath,
    folder_name: folderLeafName(folderPath),
    job_type: jobType,
    status: "queued",
    effective_status: "queued",
    total: 0,
    processed: 0,
    stats: {},
    created_at: now,
    revision: nextMockRevision(),
  };
}

export function installMockBackend(options: MockBackendOptions = {}) {
  let folderFavorites: string[] | null = options.folderFavorites ?? null;
  let savedSettings = appSettings();
  let remembered = { job_option_folders: 3, display_mode_folders: 2 };
  const galleryViews = new Map<string, Record<string, unknown>>();
  const savedSnippets = new Map<string, { name: string; text: string }[]>();
  let showcaseSets: { name: string }[] = [];
  let workflows: Workflow[] = options.workflows ?? [];
  let watermarkImageAvailable = Boolean(options.watermarkImageAvailable);
  const stories = new Map((options.studioProjects ?? []).map((entry) => [entry.path, entry]));
  const renderedByPath = new Map<string, StudioTakesResponse>();
  const rendered = (path: string): StudioTakesResponse =>
    renderedByPath.get(path) ?? {
      folder: path.replace(/\.studio-project\.json$/, ""),
      takes: [],
      references: {},
      failures: [],
      renders: [],
      ...options.studioTakes?.[path],
    };
  let thumbnailCache = {
    directory: "C:/DataForge/thumbnails",
    file_count: 1200,
    size_bytes: 48 * 1024 ** 2,
  };

  // A module singleton; offsets left by an earlier test would scroll this one.
  clearFolderScrollMemory();

  const folderByPath = Object.fromEntries(
    Object.entries(options.folderByPath ?? {}).map(([key, value]) => [
      key,
      value ? cloneFolder(value) : value,
    ]),
  );

  const folderResponses: Record<string, FolderResponse | undefined> = {
    undefined: cloneFolder(homeFolder),
    [homeFolder.path]: cloneFolder(homeFolder),
    [vacationFolder.path]: cloneFolder(vacationFolder),
    [emptyFolder.path]: cloneFolder(emptyFolder),
    ...folderByPath,
  };

  const getFavoritePaths = () => folderFavorites ?? [homeFolder.home];

  const instructionFiles: Record<InstructionKind, Map<string, string>> = {
    sysprompt: new Map(
      folderResponses[homeFolder.path]?.sysprompt_applies === false
        ? []
        : [[homeFolder.path, `${HOME_SYSPROMPT}\n`]],
    ),
    caption_rules: new Map(),
  };

  const parentFolderPath = (path: string): string | null => {
    const trimmed = path.replace(/[/\\]+$/, "");
    const index = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
    return index > 0 ? trimmed.slice(0, index) : null;
  };

  const describeInstructionFile = (
    kind: InstructionKind,
    folderPath: string,
  ): InstructionFileResponse => {
    const files = instructionFiles[kind];
    const filename = kind === "sysprompt" ? ".sysprompt" : ".captionrules";
    const text = files.get(folderPath);
    let parent = parentFolderPath(folderPath);
    let levels = 1;
    while (parent !== null && !files.has(parent)) {
      parent = parentFolderPath(parent);
      levels += 1;
    }
    return instructionFile(
      {
        text: text ?? "",
        has_file: text !== undefined,
        parent_folder: parent,
        parent_relative_path: parent === null ? null : `${"..\\".repeat(levels)}${filename}`,
        parent_text: parent === null ? "" : (files.get(parent) ?? ""),
        locked_by_job_id: null,
      },
      filename,
      folderPath,
    );
  };

  const saveInstructionFile = (kind: InstructionKind, url: URL, init?: RequestInit) => {
    const folderPath = url.searchParams.get("path") ?? "";
    const body = init?.body ? JSON.parse(init.body as string) : { text: "" };
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (text) {
      instructionFiles[kind].set(folderPath, `${text}\n`);
    } else {
      instructionFiles[kind].delete(folderPath);
    }
    return jsonResponse(describeInstructionFile(kind, folderPath));
  };

  const buildFavoritesResponse = () => ({
    favorites: getFavoritePaths().map((path) => ({
      path,
      name: path === homeFolder.home ? "Home" : folderLeafName(path),
    })),
  });

  const folderDeltas: Record<string, { since: number; report: FolderChangesResponse }[]> = {};

  const isDriveRoot = (path: string) => /^[A-Za-z]:\\$/i.test(path);

  const folderExists = (path: string | null | undefined) => {
    const pathKey = normalizeFolderKey(path);
    if (!pathKey) return false;
    if (folderResponses[pathKey] !== undefined) return true;
    return isDriveRoot(pathKey);
  };

  const recycleBin = new Map<
    string,
    { folderData: FolderResponse; item: FolderResponse["items"][number]; index: number }[]
  >();
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const requestUrl =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(requestUrl, "http://localhost");
    const method = (init?.method ?? "GET").toUpperCase();

    if (url.pathname === "/api/folders/favorites") {
      const favoritePath = normalizeFolderKey(url.searchParams.get("path"));

      if (method === "GET") {
        return jsonResponse(buildFavoritesResponse());
      }

      if (method === "POST") {
        if (!favoritePath || !folderExists(favoritePath)) {
          return jsonResponse(FOLDER_NOT_FOUND_BODY, 404);
        }

        const paths = [...getFavoritePaths()];
        if (!paths.some((entry) => normalizeFolderKey(entry) === favoritePath)) {
          paths.push(favoritePath);
        }
        folderFavorites = paths;
        return jsonResponse(buildFavoritesResponse());
      }

      if (method === "PUT") {
        const { paths } = JSON.parse(String(init?.body)) as { paths: string[] };
        const stored = getFavoritePaths();
        const front = paths.filter((path) => stored.includes(path));
        folderFavorites = [...front, ...stored.filter((path) => !front.includes(path))];
        return jsonResponse(buildFavoritesResponse());
      }

      if (method === "DELETE") {
        if (!favoritePath) {
          return jsonResponse(FOLDER_NOT_FOUND_BODY, 404);
        }

        folderFavorites = getFavoritePaths().filter(
          (entry) => normalizeFolderKey(entry) !== favoritePath,
        );
        return jsonResponse(buildFavoritesResponse());
      }
    }

    if (url.pathname === "/api/folders/open" && method === "POST") {
      const folderPath = normalizeFolderKey(url.searchParams.get("path"));
      if (!folderPath || !folderExists(folderPath)) {
        return jsonResponse(FOLDER_NOT_FOUND_BODY, 404);
      }

      return jsonResponse({ path: folderPath });
    }

    if (url.pathname === "/api/folders/create" && method === "POST") {
      const parentPath = normalizeFolderKey(url.searchParams.get("path"));
      const folderName = url.searchParams.get("name")?.trim() ?? "";

      if (!parentPath || !folderExists(parentPath)) {
        return jsonResponse(FOLDER_NOT_FOUND_BODY, 404);
      }

      if (!folderName || /[<>:"/\\|?*]/.test(folderName)) {
        return jsonResponse({ detail: "Invalid folder name" }, 400);
      }

      const createdPath = `${parentPath.replace(/[/\\]+$/, "")}\\${folderName}`;
      const parentFolder = folderResponses[parentPath];
      if (!parentFolder) {
        return jsonResponse(FOLDER_NOT_FOUND_BODY, 404);
      }

      if (
        parentFolder.subfolders.some(
          (entry) => entry.name.toLowerCase() === folderName.toLowerCase(),
        )
      ) {
        return jsonResponse({ detail: "Folder already exists" }, 409);
      }

      const createdSubfolder = {
        name: folderName,
        path: createdPath,
        hidden: false,
        file_count: 0,
        captioned_count: 0,
        issue_count: 0,
        cover: [],
      };

      parentFolder.subfolders = [...parentFolder.subfolders, createdSubfolder].sort((left, right) =>
        left.name.localeCompare(right.name, "en", { sensitivity: "base" }),
      );
      parentFolder.subfolder_count = parentFolder.subfolders.length;

      folderResponses[createdPath] = {
        ...cloneFolder(parentFolder),
        path: createdPath,
        parent: parentPath,
        breadcrumbs: [...parentFolder.breadcrumbs, { name: folderName, path: createdPath }],
        subfolders: [],
        items: [],
        item_count: 0,
        subfolder_count: 0,
        orphaned_candidate_count: 0,
        revision: nextMockRevision(),
      };

      return jsonResponse(createdSubfolder);
    }

    if (url.pathname === "/api/folders/delete" && method === "POST") {
      const folderPath = normalizeFolderKey(url.searchParams.get("path"));
      const target = folderPath ? folderResponses[folderPath] : undefined;
      if (!folderPath || !target) {
        return jsonResponse(FOLDER_NOT_FOUND_BODY, 404);
      }
      if (target.items.length > 0 || target.subfolders.length > 0) {
        return jsonResponse({ detail: "Folder is not empty" }, 409);
      }

      const parentPath = target.parent ?? "";
      const parentFolder = folderResponses[parentPath];
      if (parentFolder) {
        parentFolder.subfolders = parentFolder.subfolders.filter(
          (entry) => normalizeFolderKey(entry.path) !== folderPath,
        );
        parentFolder.subfolder_count = parentFolder.subfolders.length;
      }
      delete folderResponses[folderPath];

      return jsonResponse({ path: folderPath, parent: parentPath, deletes_to_trash: true });
    }

    if (url.pathname === "/api/folders/rename" && method === "POST") {
      const folderPath = normalizeFolderKey(url.searchParams.get("path"));
      const folderName = url.searchParams.get("name") ?? "";
      const target = folderPath ? folderResponses[folderPath] : undefined;
      if (!folderPath || !target) {
        return jsonResponse(FOLDER_NOT_FOUND_BODY, 404);
      }
      if (!folderName || /[<>:"/\\|?*]/.test(folderName)) {
        return jsonResponse({ detail: "Invalid folder name" }, 400);
      }
      if (target.items.length > 0 || target.subfolders.length > 0) {
        return jsonResponse({ detail: "Folder is not empty" }, 409);
      }

      const parentPath = target.parent ?? "";
      const parentFolder = folderResponses[parentPath];
      const taken = parentFolder?.subfolders.some(
        (entry) =>
          normalizeFolderKey(entry.path) !== folderPath &&
          entry.name.toLowerCase() === folderName.toLowerCase(),
      );
      if (taken) {
        return jsonResponse({ detail: "Folder already exists" }, 409);
      }

      const renamedPath = `${parentPath.replace(/[/\\]+$/, "")}\\${folderName}`;
      if (parentFolder) {
        parentFolder.subfolders = parentFolder.subfolders
          .map((entry) =>
            normalizeFolderKey(entry.path) === folderPath
              ? { ...entry, name: folderName, path: renamedPath }
              : entry,
          )
          .sort((left, right) =>
            left.name.localeCompare(right.name, "en", { sensitivity: "base" }),
          );
      }
      delete folderResponses[folderPath];
      folderResponses[renamedPath] = {
        ...target,
        path: renamedPath,
        breadcrumbs: [...target.breadcrumbs.slice(0, -1), { name: folderName, path: renamedPath }],
        revision: nextMockRevision(),
      };

      return jsonResponse({ source: folderPath, destination: renamedPath });
    }

    if (url.pathname === "/api/folders/roots") {
      return jsonResponse({
        home: homeFolder.home,
        roots: [
          { name: "Home", path: homeFolder.home, kind: "home" },
          { name: "C:\\", path: "C:\\", kind: "fixed" },
        ],
      });
    }

    if (url.pathname === "/api/folders/trash") {
      return jsonResponse({ deletes_to_trash: true });
    }

    if (url.pathname === "/api/folders/children") {
      const rawPath = url.searchParams.get("path");
      const pathKey = normalizeFolderKey(rawPath);
      // A folder above the known ones, such as the drive, lists those right in it.
      const held = Object.keys(folderResponses)
        .filter((path) => parentFolderPath(path) === pathKey?.replace(/\\+$/, ""))
        .map((path) => ({ name: path.slice(path.lastIndexOf("\\") + 1), path, hidden: false }));
      if (!pathKey || (!folderExists(pathKey) && held.length === 0)) {
        return jsonResponse(FOLDER_NOT_FOUND_BODY, 404);
      }

      const data = folderResponses[pathKey];
      const children = data
        ? data.subfolders.map(({ name, path, hidden }) => ({ name, path, hidden }))
        : held;
      return jsonResponse({ folder: pathKey, children });
    }

    if (url.pathname === "/api/folders/changes") {
      const pathKey = normalizeFolderKey(url.searchParams.get("path"));
      const data = pathKey ? folderResponses[pathKey] : undefined;
      if (!pathKey || !data) {
        return jsonResponse(FOLDER_NOT_FOUND_BODY, 404);
      }

      const rawSince = url.searchParams.get("since");
      const since = rawSince !== null ? Number(rawSince) : null;
      const delta =
        since !== null ? folderDeltas[pathKey]?.find((entry) => entry.since === since) : undefined;
      if (delta) {
        return jsonResponse(delta.report);
      }

      return jsonResponse({
        full: since !== data.revision,
        revision: data.revision,
        changed: [],
        removed: [],
        stale_subfolders: [],
        orphaned_candidate_count: data.orphaned_candidate_count,
      });
    }

    if (url.pathname === "/api/folders/subfolder-stats") {
      const pathKey = normalizeFolderKey(url.searchParams.get("path"));
      const data = pathKey ? folderResponses[pathKey] : undefined;
      if (!data) {
        return jsonResponse(FOLDER_NOT_FOUND_BODY, 404);
      }

      return jsonResponse({
        folder: data.path,
        subfolders: data.subfolders.map((entry) => ({
          path: entry.path,
          file_count: entry.file_count ?? 0,
          captioned_count: entry.captioned_count ?? 0,
          issue_count: entry.issue_count ?? 0,
          cover: entry.cover ?? [],
        })),
      });
    }

    if (url.pathname === "/api/folders/contents") {
      if (options.folderDelayMs) {
        await new Promise((resolve) => setTimeout(resolve, options.folderDelayMs));
      }

      if (options.failFolder) {
        return jsonResponse(FOLDER_NOT_FOUND_BODY, 404);
      }

      const rawPath = url.searchParams.get("path");
      const pathKey = normalizeFolderKey(rawPath);
      const data =
        rawPath === null || rawPath === "" ? folderResponses.undefined : folderResponses[pathKey!];
      if (!data) {
        return jsonResponse(FOLDER_NOT_FOUND_BODY, 404);
      }

      return jsonResponse(data);
    }

    if (url.pathname === "/api/video-projects") {
      const folder = normalizeFolderKey(url.searchParams.get("folder"));
      return jsonResponse({ projects: (folder && options.videoProjects?.[folder]) || [] });
    }

    if (url.pathname === "/api/studio-projects" || url.pathname === "/api/studio-projects/all") {
      const folder = url.searchParams.get("folder");
      const listed = [...stories.values()].filter((entry) => !folder || entry.folder === folder);
      return jsonResponse({
        projects: listed.map(({ path, project }) => ({
          path,
          name: project.name,
          updated_at: project.updated_at,
          thumbnail_path: null,
          prompt_count: project.items.filter((item) => item.type === "prompt").length,
          to_render_count: 0,
        })),
      });
    }

    if (url.pathname === "/api/studio-projects/project") {
      if (method === "PUT") {
        const save = JSON.parse(init?.body as string) as StudioProjectSaveRequest;
        const path = save.path ?? `${save.folder}\\${save.project.name}.studio-project.json`;
        const known = stories.get(path);
        if (known && known.project.revision !== save.base_revision) {
          return jsonResponse({ detail: "This project was saved from another window" }, 409);
        }
        const project = { ...save.project, revision: save.project.revision + 1 };
        if (known) project.revision = known.project.revision + 1;
        stories.set(path, { path, folder: save.folder, project });
        return jsonResponse({ path, revision: project.revision, updated_at: project.updated_at });
      }
      const path = url.searchParams.get("path") ?? "";
      const found = stories.get(path);
      if (!found) return jsonResponse({ detail: "Project not found" }, 404);
      if (method === "DELETE") stories.delete(path);
      return method === "DELETE" ? new Response(null, { status: 204 }) : jsonResponse(found);
    }

    if (url.pathname === "/api/studio-projects/takes") {
      return jsonResponse(rendered(url.searchParams.get("path") ?? ""));
    }

    if (url.pathname === "/api/studio-projects/text") {
      const { project, prompt_id: id } = JSON.parse(init?.body as string) as StudioTextRequest;
      const prompt = project.items.find((item) => item.type === "prompt" && item.id === id);
      const text = prompt?.type === "prompt" ? prompt.text.replace("@Mara", "<Picture 1>") : "";
      return jsonResponse({ text });
    }

    if (url.pathname === "/api/studio-projects/renders") {
      const body =
        method === "POST" ? (JSON.parse(init?.body as string) as StudioRenderRequest) : null;
      const path = body?.path ?? url.searchParams.get("path") ?? "";
      const known = rendered(path);
      const added = (body?.prompt_ids ?? []).map((id): StudioRender => ({
        project_path: path,
        prompt_id: id,
        run_id: "render-1",
        running: false,
        started_at: null,
        step: null,
        steps: null,
      }));
      const renders = body ? [...known.renders, ...added] : [];
      renderedByPath.set(path, { ...known, renders });
      return jsonResponse({ renders });
    }

    if (url.pathname === "/api/video-projects/all") {
      const projects = Object.values(options.videoProjects ?? {}).flat();
      projects.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
      return jsonResponse({ projects });
    }

    if (url.pathname === "/api/video-projects/fonts") {
      return jsonResponse({
        families: [
          { family: "Sample Sans", styles: ["Regular", "Italic", "Bold"] },
          { family: "Sample Serif", styles: ["Regular"] },
        ],
      });
    }

    if (url.pathname === "/api/video-projects/exports") {
      return jsonResponse({ exports: [] });
    }

    if (url.pathname === "/api/system/specs") {
      return jsonResponse({
        cpu_name: "Intel Core i7-12700K 12-Core Processor",
        cpu_cores: 16,
        memory_total_bytes: 32 * 1024 ** 3,
        memory_used_bytes: 8 * 1024 ** 3,
        gpu_name: "NVIDIA GeForce RTX 3080",
        gpu_memory_bytes: 10 * 1024 ** 3,
        gpu_memory_used_bytes: 4 * 1024 ** 3,
        gpu_available: true,
      });
    }

    if (url.pathname === "/api/settings") {
      if (method === "PUT") {
        const body = init?.body ? JSON.parse(init.body as string) : {};
        const next = { ...savedSettings } as Record<string, unknown>;
        for (const key of body.reset ?? []) {
          const state = savedSettings[key as AppSettingKey];
          next[key] =
            "fallback" in state
              ? { ...state, value: state.fallback, source: state.fallback_source }
              : { ...state, is_set: false, source: state.fallback_source };
        }
        for (const [key, value] of Object.entries(body)) {
          if (key === "reset") continue;
          const state = savedSettings[key as AppSettingKey];
          next[key] =
            "is_set" in state
              ? { ...state, is_set: true, source: "saved" }
              : { ...state, value, source: "saved" };
        }
        savedSettings = next as unknown as AppSettingsResponse;
      }
      return jsonResponse(savedSettings);
    }

    if (url.pathname === "/api/settings/probe" && method === "POST") {
      const body = init?.body ? JSON.parse(init.body as string) : {};
      return jsonResponse({
        reachable: true,
        detail: null,
        models: body.service === "vision" ? ["gemma4", "qwen38"] : [],
      });
    }

    if (url.pathname === "/api/preferences/remembered") {
      return jsonResponse(remembered);
    }

    if (url.pathname.startsWith("/api/preferences/remembered/") && method === "DELETE") {
      const kind = url.pathname.split("/").at(-1);
      remembered = {
        ...remembered,
        ...(kind === "job-options" ? { job_option_folders: 0 } : { display_mode_folders: 0 }),
      };
      return jsonResponse(remembered);
    }

    if (url.pathname === "/api/system/performance") {
      return jsonResponse(systemPerformance());
    }

    if (url.pathname === "/api/system/about") {
      return jsonResponse({
        version: "0.1.0",
        python_version: "3.13.1",
        platform: "Windows-11",
        ffmpeg_path: "C:\\ffmpeg\\bin\\ffmpeg.exe",
        ffmpeg_source: "path",
        env_file: null,
        database_path: "C:\\DataForge\\backend\\data\\app.db",
        thumbnail_cache_dir: "C:\\DataForge\\backend\\data\\thumbnails",
        workflows_dir: "C:\\DataForge\\comfy_workflows",
        watermark_image_path: "C:\\DataForge\\backend\\data\\watermark.png",
      });
    }

    if (url.pathname === "/api/thumbnails/cache") {
      if (method === "DELETE") {
        const cleared = {
          removed_files: thumbnailCache.file_count,
          freed_bytes: thumbnailCache.size_bytes,
        };
        thumbnailCache = { ...thumbnailCache, file_count: 0, size_bytes: 0 };
        return jsonResponse(cleared);
      }
      return jsonResponse(thumbnailCache);
    }

    if (url.pathname === "/api/duplicates" && method === "GET") {
      return jsonResponse({
        folder: url.searchParams.get("folder") ?? "",
        groups: options.duplicateGroups ?? [],
        stale: [],
        deletes_to_trash: true,
      });
    }

    if (url.pathname === "/api/duplicates/resolve" && method === "POST") {
      const body = init?.body ? JSON.parse(init.body as string) : {};
      return jsonResponse({
        kept: body.keep,
        deleted: body.discard ?? [],
        failed: [],
        deletes: (body.discard ?? []).map((path: string) => ({
          path,
          deleted: [],
          retained: [],
          recycled: [],
        })),
      });
    }

    if (url.pathname === "/api/duplicates/dismiss" && method === "POST") {
      const body = init?.body ? JSON.parse(init.body as string) : {};
      return jsonResponse({ cleared: body.paths ?? [], failed: [] });
    }

    if (url.pathname === "/api/quality/dismiss" && method === "POST") {
      const body = init?.body ? JSON.parse(init.body as string) : {};
      return jsonResponse({ cleared: body.paths ?? [], failed: [] });
    }

    if (url.pathname === "/api/media/comfy-candidate" && method === "GET") {
      const path = url.searchParams.get("path") ?? "";
      const item = Object.values(folderResponses)
        .flatMap((folderData) => folderData?.items ?? [])
        .find((entry) => entry.file.path === path);
      if (!item?.candidate.has_candidate) {
        return jsonResponse({ detail: "No candidate for this file" }, 404);
      }
      return jsonResponse({
        path,
        candidate_path: item.candidate.name ?? item.file.name,
        has_candidate: true,
        preset: "Upscale",
        prompt_id: null,
        seed: null,
        difference_percent: 3.5,
        frame_rate: null,
        source_frame_rate: null,
        frame_count: null,
        source_frame_count: null,
        duration_seconds: null,
        source_duration_seconds: null,
        length_mismatch: false,
        dropped_audio: false,
        created_at: null,
      });
    }

    if (
      (url.pathname === "/api/media/comfy-candidate/accept" ||
        url.pathname === "/api/media/comfy-candidate/reject") &&
      method === "POST"
    ) {
      const path = url.searchParams.get("path") ?? "";
      const accepted = url.pathname.endsWith("/accept");
      for (const folderData of Object.values(folderResponses)) {
        const item = folderData?.items.find((entry) => entry.file.path === path);
        if (item) {
          item.candidate.has_candidate = false;
          item.candidate.name = null;
        }
      }
      return jsonResponse({
        path,
        accepted,
        size: 1024,
        modified_at: new Date().toISOString(),
        width: 1920,
        height: 1080,
        duration: null,
      });
    }

    if (url.pathname === "/api/automation/comfy-showcase/loras") {
      const names = options.comfyLoras ?? [
        "LORAS/subject_000001000.safetensors",
        "LORAS/subject_000001500.safetensors",
      ];
      return jsonResponse({
        available: true,
        error: null,
        loras: names.map((name) => {
          const stem = (name.split(/[\\/]/).pop() ?? name).replace(/\.[^.]+$/, "");
          const match = /^(.+)_(\d{9})$/.exec(stem);
          return { name, stem, run: match?.[1] ?? stem, step: match ? Number(match[2]) : null };
        }),
      });
    }

    if (url.pathname === "/api/automation/comfy-showcase/sets") {
      if (method === "PUT") {
        const saved = JSON.parse(init?.body as string) as { name: string };
        const key = saved.name.toLowerCase();
        showcaseSets = [...showcaseSets.filter((entry) => entry.name.toLowerCase() !== key), saved];
      } else if (method === "DELETE") {
        const key = (url.searchParams.get("name") ?? "").toLowerCase();
        showcaseSets = showcaseSets.filter((entry) => entry.name.toLowerCase() !== key);
      }
      return jsonResponse({ sets: showcaseSets });
    }

    const snippetBook = /^\/api\/preferences\/snippets\/([a-z_]+)$/.exec(url.pathname)?.[1];
    if (snippetBook) {
      let book = savedSnippets.get(snippetBook) ?? [];
      if (method === "PUT") {
        const body = JSON.parse(init?.body as string) as { name: string; text: string };
        const key = body.name.toLowerCase();
        book = [...book.filter((snippet) => snippet.name.toLowerCase() !== key), body].sort(
          (a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
        );
      } else if (method === "DELETE") {
        const key = (url.searchParams.get("name") ?? "").toLowerCase();
        book = book.filter((snippet) => snippet.name.toLowerCase() !== key);
      }
      savedSnippets.set(snippetBook, book);
      return jsonResponse({ snippets: book });
    }

    if (url.pathname === "/api/workflows/run" && method === "POST") {
      const folderPath = normalizeFolderKey(url.searchParams.get("path")) ?? homeFolder.path;
      const body = JSON.parse(init?.body as string) as { name: string };
      const workflow = workflows.find((saved) => saved.name === body.name);
      if (!workflow) return jsonResponse({ detail: "No such workflow" }, 404);
      const jobs = workflow.steps.map((step, index) => ({
        ...createMockJob(folderPath, step.job_type),
        id: `job-workflow-${index}-${folderPath}`,
        workflow_run: {
          id: "run-1",
          name: workflow.name,
          step: index + 1,
          steps: workflow.steps.length,
          on_failed_files: step.on_failed_files,
        },
      }));
      return jsonResponse({ jobs });
    }

    if (url.pathname === "/api/workflows") {
      if (method === "PUT") {
        const body = JSON.parse(init?.body as string) as {
          workflow: Workflow;
          previous_name: string | null;
        };
        const replaced = (body.previous_name ?? body.workflow.name).toLowerCase();
        const key = body.workflow.name.toLowerCase();
        workflows = [
          ...workflows.filter((saved) => ![replaced, key].includes(saved.name.toLowerCase())),
          body.workflow,
        ].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
      } else if (method === "DELETE") {
        const key = (url.searchParams.get("name") ?? "").toLowerCase();
        workflows = workflows.filter((saved) => saved.name.toLowerCase() !== key);
      }
      return jsonResponse({ workflows });
    }

    if (url.pathname === "/api/system/vision-llm") {
      const reachable = !options.visionUnreachable;
      const servedModel =
        options.visionServedModel !== undefined
          ? options.visionServedModel
          : reachable
            ? "qwen38"
            : null;
      const loaded = options.visionLoaded ?? (reachable && servedModel !== null);
      const detail =
        options.visionDetail !== undefined
          ? options.visionDetail
          : options.visionUnreachable
            ? "Vision server is not reachable."
            : null;
      return jsonResponse({
        model: "qwen38",
        base_url: "http://127.0.0.1:8888/v1",
        served_model: servedModel,
        thinking_choices: options.thinkingChoices ?? null,
        detail,
        reachable,
        loaded,
      });
    }

    if (url.pathname === "/api/preferences/ui") {
      if (method === "PUT") {
        const body = init?.body ? JSON.parse(init.body as string) : {};
        return jsonResponse({ theme: body.theme ?? "system" });
      }

      return jsonResponse({ theme: "system" });
    }

    if (url.pathname === "/api/preferences/gallery-display") {
      const body = method === "PUT" && init?.body ? JSON.parse(init.body as string) : {};
      const folder = String(body.folder_path ?? url.searchParams.get("path") ?? "");
      const { folder_path: _folder, ...change } = body as Record<string, unknown>;
      const view = {
        mode: "large",
        sort: folder === STARRED_VIEW_KEY ? DEFAULT_STARRED_SORT : FIXTURE_SORT,
        caption_filter: "all",
        media_type_filter: "all",
        file_filter: "all",
        ranges: {},
        ...galleryViews.get(folder),
        ...Object.fromEntries(Object.entries(change).filter(([, value]) => value != null)),
      };
      galleryViews.set(folder, view);
      return jsonResponse({ ...view, folder_path: folder });
    }

    if (url.pathname === "/api/preferences/automation") {
      return jsonResponse(emptyAutomationSettings(url.searchParams.get("path") ?? ""));
    }

    if (url.pathname === "/api/folder-instructions" && method === "GET") {
      const folderPath = url.searchParams.get("path") ?? "";
      return jsonResponse({
        sysprompt: describeInstructionFile("sysprompt", folderPath),
        caption_rules: describeInstructionFile("caption_rules", folderPath),
        caption_rules_template: MOCK_CAPTION_RULES_TEMPLATE,
      });
    }

    if (url.pathname === "/api/sysprompt" && method === "PUT") {
      return saveInstructionFile("sysprompt", url, init);
    }

    if (url.pathname === "/api/caption-rules" && method === "PUT") {
      return saveInstructionFile("caption_rules", url, init);
    }

    if (url.pathname === "/api/folder-note" && method === "PUT") {
      const pathKey = normalizeFolderKey(url.searchParams.get("path"));
      const body = init?.body ? JSON.parse(init.body as string) : { text: "" };
      const text = typeof body.text === "string" ? body.text.trim() : "";
      for (const folder of Object.values(folderResponses)) {
        if (folder && normalizeFolderKey(folder.path) === pathKey) folder.note = text;
      }
      return jsonResponse({ text });
    }

    if (url.pathname === "/api/caption/backup" && method === "GET") {
      const path = url.searchParams.get("path") ?? "";
      const backup = options.captionBackups?.[path];
      return jsonResponse({ exists: backup !== undefined, description: backup ?? null });
    }

    if (url.pathname === "/api/caption/backup/summary" && method === "GET") {
      const backups = options.captionBackups ?? {};
      const total = Object.keys(backups).length;
      const summary: CaptionBackupSummaryResponse = {
        exists: total > 0,
        total,
        updated_at: total > 0 ? "2026-01-01T12:00:00Z" : null,
      };
      return jsonResponse(summary);
    }

    if (url.pathname === "/api/caption/backup/compare" && method === "POST") {
      const folderPath = normalizeFolderKey(url.searchParams.get("path")) ?? homeFolder.path;
      const folderData = folderResponses[folderPath];
      const body = init?.body ? JSON.parse(init.body as string) : {};
      const backups = options.captionBackups ?? {};
      if (Object.keys(backups).length === 0) {
        return jsonResponse({ detail: "No caption backup found in .backup" }, 400);
      }
      const scopedSet = Array.isArray(body.paths) ? new Set<string>(body.paths) : null;
      const needle = typeof body.query === "string" ? body.query.trim().toLowerCase() : "";
      const folderItems = folderData?.items ?? [];
      const scopedItems = scopedSet
        ? folderItems.filter((item) => scopedSet.has(item.file.path))
        : folderItems;

      const response: CaptionBackupCompareResponse = {
        total: 0,
        changed: 0,
        missing: 0,
        unreadable: 0,
        unchanged: 0,
        orphaned: 0,
        updated_at: "2026-01-01T12:00:00Z",
        items: [],
      };
      for (const [path, backup] of Object.entries(backups)) {
        if (scopedSet && !scopedSet.has(path)) continue;
        const item = scopedItems.find((entry) => entry.file.path === path);
        if (!item) {
          if (!scopedSet) {
            response.orphaned += 1;
            response.total += 1;
          }
          continue;
        }
        response.total += 1;
        const meta = options.captionBackupMeta?.[path];
        const current = item.caption.description?.trim() || null;
        if (meta?.backupUnreadable) {
          response.unreadable += 1;
          if (
            !needle ||
            item.file.name.toLowerCase().includes(needle) ||
            (current ?? "").toLowerCase().includes(needle)
          ) {
            response.items.push({
              name: item.file.name,
              path: item.file.path,
              kind: "unreadable",
              media_type: item.file.media_type,
              error: "Could not read the backed up caption",
              can_restore: false,
            });
          }
          continue;
        }
        if (meta?.currentUnreadable || item.caption.status === "unreadable") {
          response.unreadable += 1;
          if (
            !needle ||
            item.file.name.toLowerCase().includes(needle) ||
            backup.toLowerCase().includes(needle)
          ) {
            response.items.push({
              name: item.file.name,
              path: item.file.path,
              kind: "unreadable",
              media_type: item.file.media_type,
              error: "Could not read the current caption",
              can_restore: true,
            });
          }
          continue;
        }
        if ((current ?? "") === backup) {
          response.unchanged += 1;
          continue;
        }
        const kind = current === null ? "missing" : "changed";
        response[kind] += 1;
        if (
          !needle ||
          item.file.name.toLowerCase().includes(needle) ||
          (current ?? "").toLowerCase().includes(needle) ||
          backup.toLowerCase().includes(needle)
        ) {
          response.items.push({
            name: item.file.name,
            path: item.file.path,
            kind,
            media_type: item.file.media_type,
            error: null,
            can_restore: true,
          });
        }
      }
      return jsonResponse(response);
    }

    if (url.pathname === "/api/caption/backup/diff" && method === "GET") {
      const path = url.searchParams.get("path") ?? "";
      const backup = options.captionBackups?.[path];
      if (backup === undefined) {
        return jsonResponse({ detail: "No backed up caption found" }, 404);
      }
      const item = Object.values(folderResponses)
        .flatMap((folderData) => folderData?.items ?? [])
        .find((entry) => entry.file.path === path);
      const meta = options.captionBackupMeta?.[path];
      const currentUnreadable = Boolean(
        meta?.currentUnreadable || item?.caption.status === "unreadable",
      );
      const backupUnreadable = Boolean(meta?.backupUnreadable);
      const current = currentUnreadable ? null : item?.caption.description?.trim() || null;
      const diff: CaptionBackupDiffResponse = {
        name: item?.file.name ?? path.split(/[\\/]/).pop() ?? path,
        path,
        current,
        backup: backupUnreadable ? null : backup,
        current_extension: item?.caption.has_caption_file
          ? (item.caption.extension ?? ".txt")
          : null,
        backup_extension: meta?.extension ?? ".txt",
        revision: item?.caption.revision ?? null,
        backup_updated_at: "2026-01-01T12:00:00Z",
        error: backupUnreadable
          ? "Could not read the backed up caption"
          : currentUnreadable
            ? "Could not read the current caption"
            : null,
        can_restore: !backupUnreadable,
      };
      return jsonResponse(diff);
    }

    if (url.pathname === "/api/caption/backup/restore" && method === "POST") {
      const path = url.searchParams.get("path") ?? "";
      const backup = options.captionBackups?.[path];
      if (backup === undefined) {
        return jsonResponse({ detail: "No backed up caption found" }, 404);
      }
      const meta = options.captionBackupMeta?.[path];
      if (meta?.backupUnreadable) {
        return jsonResponse({ detail: "Could not read the backed up caption" }, 400);
      }
      const body = init?.body ? JSON.parse(init.body as string) : {};
      const current = Object.values(folderResponses)
        .flatMap((folderData) => folderData?.items ?? [])
        .find((entry) => entry.file.path === path);
      if ((current?.caption.revision ?? null) !== (body.base_revision ?? null)) {
        return jsonResponse(
          { detail: "The caption changed since it was loaded", code: "caption_conflict" },
          409,
        );
      }
      const savedRevision = `caption-${nextMockRevision()}`;
      const captionExtension = meta?.extension ?? current?.caption.extension ?? ".txt";
      const hasDescription = backup.trim().length > 0;
      let savedItem: (typeof homeFolder.items)[number] | undefined;
      for (const folderData of Object.values(folderResponses)) {
        if (!folderData) continue;
        const item = folderData.items.find((entry) => entry.file.path === path);
        if (!item) continue;
        savedItem = item;
        item.caption.revision = savedRevision;
        item.caption.read_error = null;
        item.caption.extension = captionExtension;
        item.caption.description = hasDescription ? backup : null;
        item.caption.has_description = hasDescription;
        item.caption.has_caption_file = true;
        item.caption.status = hasDescription ? "text" : "empty";
      }
      return jsonResponse({
        description: hasDescription ? backup : null,
        has_description: hasDescription,
        has_caption_file: true,
        caption_status: hasDescription ? "text" : "empty",
        caption_revision: savedRevision,
        caption_read_error: null,
        caption_extension: captionExtension,
        caption_file: path.replace(/\.[^.]+$/, captionExtension),
        issue_fixes: savedItem?.review.issue_fixes ?? [],
        rule_findings: savedItem?.review.rule_findings ?? [],
        has_issue_file: savedItem?.review.has_issue_file ?? false,
      });
    }

    if (url.pathname === "/api/caption" && method === "GET") {
      const path = url.searchParams.get("path") ?? "";
      const folderData =
        folderResponses[
          Object.keys(folderResponses).find(
            (key) =>
              key !== "undefined" &&
              folderResponses[key]?.items.some((item) => item.file.path === path),
          ) ?? ""
        ];
      const item = folderData?.items.find((entry) => entry.file.path === path);

      const caption: CaptionSaveResponse = {
        description: item?.caption.description ?? null,
        has_description: item?.caption.has_description ?? false,
        has_caption_file: item?.caption.has_caption_file ?? false,
        caption_status: item?.caption.status ?? "none",
        caption_revision: item?.caption.revision ?? null,
        caption_read_error: item?.caption.read_error ?? null,
        caption_extension: item?.caption.has_caption_file
          ? (item.caption.extension ?? ".txt")
          : null,
        caption_file: path.replace(/\.[^.]+$/, item?.caption.extension ?? ".txt"),
        issue_fixes: item?.review.issue_fixes ?? [],
        rule_findings: item?.review.rule_findings ?? [],
        has_issue_file: item?.review.has_issue_file ?? false,
      };
      return jsonResponse(caption);
    }

    if (url.pathname === "/api/caption" && method === "PUT") {
      const path = url.searchParams.get("path") ?? "";
      const body = init?.body ? JSON.parse(init.body as string) : { text: "" };
      const text = typeof body.text === "string" ? body.text : "";
      const hasDescription = text.length > 0;
      const resolveIssue = body.resolve_issue === true;
      let savedItem: (typeof homeFolder.items)[number] | undefined;
      // Like the server: a save names the revision it was edited from, or is refused.
      const current = Object.values(folderResponses)
        .flatMap((folderData) => folderData?.items ?? [])
        .find((entry) => entry.file.path === path);
      if ((current?.caption.revision ?? null) !== (body.base_revision ?? null)) {
        return jsonResponse(
          { detail: "The caption changed since it was loaded", code: "caption_conflict" },
          409,
        );
      }
      const savedRevision = `caption-${nextMockRevision()}`;
      // Like the server: an existing .json caption is written in place, a new one is a .txt.
      const captionExtension = current?.caption.extension ?? ".txt";

      for (const folderData of Object.values(folderResponses)) {
        if (!folderData) continue;
        const item = folderData.items.find((entry) => entry.file.path === path);
        if (!item) continue;
        savedItem = item;
        item.caption.revision = savedRevision;
        item.caption.read_error = null;
        item.caption.extension = captionExtension;

        item.caption.description = hasDescription ? text : null;
        item.caption.has_description = hasDescription;
        item.caption.has_caption_file = true;
        item.caption.status = hasDescription ? "text" : "empty";

        if (resolveIssue) {
          item.review.issue_fixes = [];
          item.review.rule_findings = [];
          item.review.has_issue_file = false;
        }
      }

      const issueFields = {
        issue_fixes: savedItem?.review.issue_fixes ?? [],
        rule_findings: savedItem?.review.rule_findings ?? [],
        has_issue_file: savedItem?.review.has_issue_file ?? false,
      };

      return jsonResponse({
        description: text || null,
        has_description: hasDescription,
        has_caption_file: true,
        caption_status: hasDescription ? "text" : "empty",
        caption_revision: savedRevision,
        caption_read_error: null,
        caption_extension: captionExtension,
        caption_file: path.replace(/\.[^.]+$/, captionExtension),
        ...issueFields,
      });
    }

    if (url.pathname === "/api/comfy-workflow") {
      return jsonResponse({ has_workflow: false });
    }

    if (url.pathname === "/api/comfy-workflow/prompts") {
      return jsonResponse({
        has_workflow: false,
        branches: [],
        matched_node_id: null,
        orphan_prompts: [],
        has_editor_workflow: false,
        matched_by: [],
      });
    }

    if (url.pathname === "/api/media/audio-info" && method === "GET") {
      const path = url.searchParams.get("path") ?? "";
      const item = Object.values(folderResponses)
        .flatMap((folderData) => folderData?.items ?? [])
        .find((entry) => entry.file.path === path);
      const isAudioFile = /\.(wav|mp3|flac|ogg|m4a|opus|aac)$/i.test(path);
      const hasAudio = isAudioFile ? true : (item?.file.has_audio ?? false);
      return jsonResponse({
        path,
        has_audio: hasAudio,
        codec: hasAudio ? (isAudioFile ? "wav" : "aac") : null,
        channels: hasAudio ? "stereo" : null,
        sample_rate: hasAudio ? 48000 : null,
        kbps: hasAudio ? 192 : null,
        duration: item?.file.duration ?? (hasAudio ? 12 : null),
        frame_rate: isAudioFile ? null : (item?.file.frame_rate ?? 24),
      });
    }

    if (url.pathname === "/api/media/open" && method === "POST") {
      const path = url.searchParams.get("path") ?? "";
      const fileName = path.split(/[/\\]/).pop() ?? "";
      const isImage = /\.(png|jpe?g|webp|bmp)$/i.test(fileName);

      if (!path || !isImage) {
        return jsonResponse({ detail: "Only image files can be opened in the image viewer" }, 400);
      }

      return jsonResponse({ path });
    }

    if (
      (url.pathname === "/api/media/move/preview" || url.pathname === "/api/media/copy/preview") &&
      method === "POST"
    ) {
      const destination = normalizeFolderKey(url.searchParams.get("destination"));
      const body = init?.body ? JSON.parse(init.body as string) : { paths: [] };
      const paths = Array.isArray(body.paths) ? body.paths : [];

      if (!destination || !folderExists(destination)) {
        return jsonResponse(FOLDER_NOT_FOUND_BODY, 404);
      }

      const destinationFolder = folderResponses[destination];
      const existingNames = new Set(destinationFolder?.items.map((item) => item.file.name) ?? []);
      const eligible: string[] = [];
      const conflicts: string[] = [];
      const skipped: string[] = [];

      for (const path of paths) {
        const normalizedPath = normalizeFolderKey(path);
        const fileName = normalizedPath?.split(/[/\\]/).pop();
        if (!normalizedPath || !fileName) continue;

        const parent = normalizedPath.replace(/[/\\][^/\\]+$/, "");
        if (parent === destination) {
          skipped.push(normalizedPath);
          continue;
        }

        if (existingNames.has(fileName)) {
          conflicts.push(fileName);
        } else {
          eligible.push(fileName);
        }
      }

      return jsonResponse({ eligible, conflicts, skipped });
    }

    if (
      (url.pathname === "/api/media/move" || url.pathname === "/api/media/copy") &&
      method === "POST"
    ) {
      const isCopy = url.pathname === "/api/media/copy";
      const destination = normalizeFolderKey(url.searchParams.get("destination"));
      const overwrite = url.searchParams.get("overwrite") === "true";
      const body = init?.body ? JSON.parse(init.body as string) : { paths: [] };
      const paths = Array.isArray(body.paths) ? body.paths : [];

      if (!destination || !folderExists(destination)) {
        return jsonResponse(FOLDER_NOT_FOUND_BODY, 404);
      }

      const destinationFolder = folderResponses[destination];
      if (!destinationFolder) {
        return jsonResponse(FOLDER_NOT_FOUND_BODY, 404);
      }

      const transferred: Array<{ source: string; destination: string; files: string[] }> = [];
      const skipped: string[] = [];
      const failed: Array<{ path: string; detail: string }> = [];

      for (const path of paths) {
        const normalizedPath = normalizeFolderKey(path);
        if (!normalizedPath) continue;

        const fileName = normalizedPath.split(/[/\\]/).pop() ?? "";
        const parent = normalizedPath.replace(/[/\\][^/\\]+$/, "");
        const existingIndex = destinationFolder.items.findIndex(
          (item) => item.file.name.toLowerCase() === fileName.toLowerCase(),
        );

        if (parent === destination) {
          skipped.push(normalizedPath);
          continue;
        }

        if (existingIndex >= 0 && !overwrite) {
          continue;
        }

        let sourceFolder: FolderResponse | undefined;
        for (const folderData of Object.values(folderResponses)) {
          if (!folderData) continue;
          const index = folderData.items.findIndex((entry) => entry.file.path === normalizedPath);
          if (index >= 0) {
            sourceFolder = folderData;
            const item = isCopy ? folderData.items[index] : folderData.items.splice(index, 1)[0];
            folderData.item_count = folderData.items.length;

            if (existingIndex >= 0) {
              destinationFolder.items.splice(existingIndex, 1);
            }

            const destinationPath = `${destination.replace(/[/\\]+$/, "")}\\${item.file.name}`;
            destinationFolder.items.push({
              ...item,
              file: { ...item.file, path: destinationPath },
            });
            destinationFolder.item_count = destinationFolder.items.length;

            const files = [item.file.name];
            if (item.caption.has_caption_file) {
              files.push(item.file.name.replace(/\.[^.]+$/, ".txt"));
            }

            transferred.push({
              source: normalizedPath,
              destination: destinationPath,
              files,
            });
            break;
          }
        }

        if (!sourceFolder) {
          failed.push({ path: normalizedPath, detail: "Media file not found" });
        }
      }

      return jsonResponse({ transferred, skipped, failed });
    }

    if (url.pathname === "/api/media/rename" && method === "POST") {
      const path = url.searchParams.get("path") ?? "";
      const stem = url.searchParams.get("name") ?? "";

      for (const folderData of Object.values(folderResponses)) {
        const item = folderData?.items.find((entry) => entry.file.path === path);
        if (!folderData || !item) continue;

        const renamedName = `${stem}${item.file.name.slice(item.file.name.lastIndexOf("."))}`;
        if (folderData.items.some((entry) => entry !== item && entry.file.name === renamedName)) {
          return jsonResponse({ detail: `"${renamedName}" already exists in this folder.` }, 409);
        }

        const renamedPath = `${path.slice(0, path.length - item.file.name.length)}${renamedName}`;
        item.file.name = renamedName;
        item.file.path = renamedPath;
        return jsonResponse({ source: path, destination: renamedPath });
      }

      return jsonResponse({ detail: "Media file not found" }, 404);
    }

    // The default folder's listing is a copy of the home folder's, so it is left out here.
    if (url.pathname === "/api/stars/contents") {
      const seen = new Set<string>();
      const items = Object.entries(folderResponses).flatMap(([key, data]) =>
        key === "undefined" || !data
          ? []
          : data.items.filter((item) => {
              if (item.file.starred_at == null || seen.has(item.file.path)) return false;
              seen.add(item.file.path);
              return true;
            }),
      );
      return jsonResponse({ items, unavailable_count: 0 });
    }

    if (url.pathname === "/api/stars" && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as StarUpdateRequest;
      const stars: StarState[] = [];
      const failed: StarFailure[] = [];
      for (const star of body.stars) {
        const listed = Object.values(folderResponses).flatMap(
          (data) => data?.items.filter((entry) => entry.file.path === star.path) ?? [],
        );
        if (listed.length === 0 && star.starred_at) {
          failed.push({ path: star.path, detail: `${folderLeafName(star.path)} no longer exists` });
          continue;
        }
        for (const entry of listed) entry.file.starred_at = star.starred_at;
        stars.push(star);
      }
      return jsonResponse({ stars, failed });
    }

    if (url.pathname === "/api/media/restore" && method === "POST") {
      const { path, starred_at: starredAt } = JSON.parse(String(init?.body ?? "{}")) as {
        path: string;
        starred_at?: string | null;
      };
      const entries = recycleBin.get(path);
      if (!entries || entries.length === 0) {
        return jsonResponse({ restored: [], missing: [path], failed: [] });
      }
      recycleBin.delete(path);
      for (const entry of entries) {
        entry.item.file.starred_at = starredAt ?? null;
        entry.folderData.items.splice(entry.index, 0, entry.item);
        entry.folderData.item_count = entry.folderData.items.length;
        entry.folderData.revision = nextMockRevision();
      }
      return jsonResponse({ restored: [path], missing: [], failed: [] });
    }

    if (url.pathname === "/api/media") {
      if (method === "DELETE") {
        const path = url.searchParams.get("path") ?? "";
        const deleted = [path.split(/[/\\]/).pop() ?? "file"];
        let starredAt: string | null = null;
        const recycledEntries: {
          folderData: FolderResponse;
          item: FolderResponse["items"][number];
          index: number;
        }[] = [];

        for (const folderData of Object.values(folderResponses)) {
          if (!folderData) continue;
          const index = folderData.items.findIndex((entry) => entry.file.path === path);
          if (index < 0) continue;
          const item = folderData.items[index];
          if (recycledEntries.length === 0) {
            starredAt = item.file.starred_at ?? null;
            if (item.caption.has_caption_file) {
              deleted.push(item.file.name.replace(/\.[^.]+$/, ".txt"));
            }
          }
          item.file.starred_at = null;
          folderData.items.splice(index, 1);
          folderData.item_count = folderData.items.length;
          folderData.revision = nextMockRevision();
          recycledEntries.push({ folderData, item, index });
        }
        if (options.recycleOnDelete && recycledEntries.length > 0) {
          recycleBin.set(path, recycledEntries);
        }

        const retained = options.retainedOnDelete?.[path] ?? [];
        return jsonResponse({
          path,
          deleted: deleted.filter((name) => !retained.some((kept) => kept.endsWith(name))),
          retained: retained.map((kept) => ({ path: kept, message: "The file is in use" })),
          // Unless recycling: as where deletes are permanent, nothing to undo.
          recycled: recycleBin.has(path) ? [path] : [],
          starred_at: recycleBin.has(path) ? starredAt : null,
        });
      }

      return new Response(MINIMAL_PNG, {
        status: 200,
        headers: { "Content-Type": "image/png" },
      });
    }

    if (url.pathname === "/api/thumbnail") {
      return new Response(MINIMAL_PNG, {
        status: 200,
        headers: {
          "Content-Type": "image/jpeg",
          "Cache-Control": "public, max-age=31536000, immutable",
        },
      });
    }

    if (url.pathname === "/api/animation-info") {
      const path = url.searchParams.get("path") ?? "";
      const fallback = path.toLowerCase().endsWith(WEBP_EXTENSION) ? 1 : 24;
      return jsonResponse({ frame_count: options.animationFrames?.[path] ?? fallback });
    }

    if (url.pathname === "/api/animation-frame") {
      return new Response(MINIMAL_PNG, {
        status: 200,
        headers: {
          "Content-Type": "image/jpeg",
          "Cache-Control": "public, max-age=31536000, immutable",
        },
      });
    }

    if (url.pathname === "/api/operations/catalog" && method === "GET") {
      return jsonResponse({ operations: MOCK_OPERATION_CATALOG });
    }

    const opMatch = /^\/api\/operations\/([a-z_]+)\/(plan|sample|start)$/.exec(url.pathname);
    if (opMatch && method === "POST") {
      const opId = opMatch[1] as OperationId;
      const action = opMatch[2];
      const folderPath = normalizeFolderKey(url.searchParams.get("path")) ?? homeFolder.path;
      const body = init?.body ? (JSON.parse(String(init.body)) as OperationRequest) : {};
      const settings = body.settings ?? {};
      const folderData = folderResponses[folderPath];
      const folderItems = folderData?.items ?? [];
      const itemByPath = new Map(folderItems.map((entry) => [entry.file.path, entry]));
      const scopedItems: GalleryItem[] = Array.isArray(body.paths)
        ? body.paths.map(
            (filePath) => itemByPath.get(filePath) ?? syntheticGalleryItem(filePath, folderPath),
          )
        : folderItems;

      if (action === "start" && NATIVE_OPERATION_IDS.has(opId)) {
        return jsonResponse(createMockJob(folderPath, opId));
      }

      if (action === "sample") {
        if (opId === "replace_captions") {
          const { apply, error } = buildMockReplacer({
            mode: settings.mode as CaptionReplaceMode | undefined,
            search: settings.search as string | undefined,
            replacement: settings.replacement as string | undefined,
            use_regex: settings.use_regex as boolean | undefined,
            case_sensitive: settings.case_sensitive as boolean | undefined,
          });
          if (error || !apply) {
            return jsonResponse({
              folder: folderPath,
              total: 0,
              matched: 0,
              matched_paths: [],
              samples: [],
              error,
            });
          }
          const captioned = scopedItems.filter(
            (item) =>
              item.file.media_type !== "audio" &&
              item.file.media_type !== "model" &&
              item.caption.has_description &&
              item.caption.status !== "unreadable",
          );
          const matchedPaths: string[] = [];
          const samples: Array<{ name: string; before: string; after: string }> = [];
          for (const item of captioned) {
            const before = item.caption.description ?? "";
            const edited = apply(before);
            if (edited !== null) {
              matchedPaths.push(item.file.path);
              if (samples.length < 3) {
                samples.push({ name: item.file.name, before, after: edited.trim() });
              }
            }
          }
          return jsonResponse({
            folder: folderPath,
            total: captioned.length,
            matched: matchedPaths.length,
            matched_paths: matchedPaths,
            samples,
            error: null,
          });
        }

        if (opId === "edit_captions") {
          return jsonResponse({ samples: options.editSamples ?? [] });
        }

        if (opId === "resize") {
          return jsonResponse({ sources: options.resizeSources ?? {} });
        }
      }

      if (action === "plan" && NATIVE_OPERATION_IDS.has(opId)) {
        const visionProblem = options.visionUnreachable ? "Vision server is not reachable." : null;
        const instructionReady = (kind: InstructionKind) => {
          const desc = describeInstructionFile(kind, folderPath);
          return Boolean(desc.has_file || desc.parent_folder);
        };

        if (opId === "batch_rename") {
          const stem = String(settings.stem ?? "").trim();
          const startNumber = Number(settings.start_number ?? 1);
          let problem: string | null = null;
          if (!stem) problem = "Enter a name stem.";
          else if (
            stem === "." ||
            stem === ".." ||
            /[<>:"/\\|?*]/.test(stem) ||
            mockHasControlChars(stem)
          ) {
            problem = 'A name cannot contain < > : " / \\ | ? *';
          } else if (!Number.isInteger(startNumber) || startNumber < 0) {
            problem = "Start number must be 0 or higher.";
          }
          return jsonResponse(
            buildMockOperationPlan(
              scopedItems,
              [{ key: "write", tone: "run", label: "Rename", active: true }],
              () => "write",
              { problem },
            ),
          );
        }

        if (opId === "auto_caption") {
          const captionFormat = (settings.caption_format as CaptionFormat | undefined) ?? "text";
          const problem = !instructionReady("sysprompt")
            ? "Add a system prompt in Instructions first."
            : visionProblem;
          return jsonResponse(
            buildMockOperationPlan(
              scopedItems,
              [
                { key: "from_scratch", tone: "run", label: "Write a caption", active: true },
                { key: "draft", tone: "attn", label: "Expand a short draft", active: true },
                {
                  key: "keep",
                  tone: "dim",
                  label: captionFormat === "ideogram" ? "Keep, complete" : "Keep, long enough",
                },
                {
                  key: "unsupported",
                  tone: "dim",
                  label: "Skip, format not supported",
                  rare: true,
                },
              ],
              (item) => {
                if (captionFormat === "ideogram" && item.file.media_type === "video") {
                  return "unsupported";
                }
                if (item.caption.status === "unreadable") return "unsupported";
                if (!item.caption.has_description) return "from_scratch";
                const text = item.caption.description?.trim() ?? "";
                if (text.length < 30) return "draft";
                return "keep";
              },
              { problem, sharedStem: true },
            ),
          );
        }

        if (opId === "set_captions") {
          const caption = String(settings.caption ?? "");
          const overwrite = Boolean(settings.overwrite);
          const trimmed = caption.trim();
          const clearing = !trimmed && overwrite;
          const problem = !trimmed && !overwrite ? "Enter the caption text." : null;
          const plan = buildMockOperationPlan(
            scopedItems,
            clearing
              ? [
                  { key: "over", tone: "attn", label: "Clear the caption", active: true },
                  { key: "keep", tone: "dim", label: "Has no caption" },
                ]
              : [
                  { key: "write", tone: "run", label: "Write", active: true },
                  { key: "over", tone: "attn", label: "Overwrite", active: true },
                  { key: "keep", tone: "dim", label: "Keep the existing caption" },
                ],
            (item) => {
              if (item.caption.status === "unreadable") return overwrite ? "over" : "keep";
              const text = item.caption.description ?? "";
              const ideogramText = mockIdeogramDescription(text);
              const effective = ideogramText !== null ? ideogramText : text.trim();
              if (!effective) return clearing ? "keep" : "write";
              return overwrite ? "over" : "keep";
            },
            { problem, sharedStem: true, deduplicateLegend: false },
          );
          if (clearing) {
            plan.verb = `Clear ${plan.action_count.toLocaleString("en-US")} ${
              plan.action_count === 1 ? "caption" : "captions"
            }`;
          }
          return jsonResponse(plan);
        }

        if (opId === "replace_captions") {
          const { apply, error } = buildMockReplacer({
            mode: settings.mode as CaptionReplaceMode | undefined,
            search: settings.search as string | undefined,
            replacement: settings.replacement as string | undefined,
            use_regex: settings.use_regex as boolean | undefined,
            case_sensitive: settings.case_sensitive as boolean | undefined,
          });
          return jsonResponse(
            buildMockOperationPlan(
              scopedItems,
              [
                { key: "write", tone: "run", label: "Caption changes", active: true },
                { key: "keep", tone: "dim", label: "No match" },
              ],
              (item) => {
                if (
                  !apply ||
                  !item.caption.has_description ||
                  item.caption.status === "unreadable"
                ) {
                  return "keep";
                }
                return apply(item.caption.description ?? "") !== null ? "write" : "keep";
              },
              { problem: error, sharedStem: true },
            ),
          );
        }

        if (opId === "edit_captions") {
          const instruction = String(settings.instruction ?? "").trim();
          const problem = !instruction ? "Enter an instruction." : visionProblem;
          return jsonResponse(
            buildMockOperationPlan(
              scopedItems,
              [
                { key: "write", tone: "run", label: "Rewrite", active: true },
                { key: "keep", tone: "dim", label: "Skip, no caption" },
              ],
              (item) =>
                item.caption.has_description && item.caption.status !== "unreadable"
                  ? "write"
                  : "keep",
              { problem, sharedStem: true },
            ),
          );
        }

        if (opId === "verify_captions") {
          return jsonResponse(
            buildMockOperationPlan(
              scopedItems,
              [
                { key: "write", tone: "run", label: "Verify", active: true },
                { key: "keep", tone: "dim", label: "Skip, no caption" },
              ],
              (item) =>
                item.caption.has_description && item.caption.status !== "unreadable"
                  ? "write"
                  : "keep",
              { problem: visionProblem },
            ),
          );
        }

        if (opId === "check_caption_rules") {
          const problem = instructionReady("caption_rules")
            ? null
            : "Add caption rules in Instructions first.";
          return jsonResponse(
            buildMockOperationPlan(
              scopedItems,
              [
                { key: "write", tone: "run", label: "Check", active: true },
                { key: "keep", tone: "dim", label: "Skip, no caption" },
              ],
              (item) =>
                item.caption.has_description && item.caption.status !== "unreadable"
                  ? "write"
                  : "keep",
              { problem },
            ),
          );
        }

        if (opId === "backup_captions") {
          const backups = options.captionBackups ?? {};
          const overwrite = Boolean(settings.overwrite);
          return jsonResponse(
            buildMockOperationPlan(
              scopedItems,
              [
                { key: "write", tone: "run", label: "Copy", active: true },
                { key: "keep", tone: "dim", label: "Already backed up", rare: true },
                { key: "skip", tone: "dim", label: "Skip, no caption" },
              ],
              (item) => {
                if (!item.caption.has_caption_file) return "skip";
                if (!overwrite && item.file.path in backups) return "keep";
                return "write";
              },
              { sharedStem: true },
            ),
          );
        }

        if (opId === "restore_captions") {
          const backups = options.captionBackups ?? {};
          const backupEntries = Object.entries(backups);
          if (backupEntries.length === 0) {
            return jsonResponse(
              buildMockOperationPlan(
                scopedItems,
                [
                  { key: "write", tone: "run", label: "Restore", active: true },
                  { key: "keep", tone: "dim", label: "Same as the backup" },
                  { key: "skip", tone: "dim", label: "Not in the backup" },
                ],
                () => "skip",
                { problem: "No caption backup in this folder.", sharedStem: true },
              ),
            );
          }
          const mediaPaths = new Set(scopedItems.map((item) => item.file.path));
          const orphaned = Array.isArray(body.paths)
            ? 0
            : backupEntries.filter(([path]) => !mediaPaths.has(path)).length;
          const note =
            orphaned > 0
              ? `${orphaned} ${orphaned === 1 ? "backup has" : "backups have"} no media and will be skipped.`
              : null;
          return jsonResponse(
            buildMockOperationPlan(
              scopedItems,
              [
                { key: "write", tone: "run", label: "Restore", active: true },
                { key: "keep", tone: "dim", label: "Same as the backup" },
                { key: "skip", tone: "dim", label: "Not in the backup" },
              ],
              (item) => {
                if (!(item.file.path in backups)) return "skip";
                const current = item.caption.description?.trim() || "";
                return current === backups[item.file.path] ? "keep" : "write";
              },
              { note, sharedStem: true },
            ),
          );
        }

        if (opId === "trim_video") {
          const maxSeconds = Number(settings.max_seconds ?? 5);
          const resetTrim = Boolean(settings.reset_trim);
          return jsonResponse(
            buildMockOperationPlan(
              scopedItems,
              resetTrim
                ? [
                    { key: "write", tone: "run", label: "Clear trim", active: true },
                    { key: "keep", tone: "dim", label: "Not trimmed" },
                    { key: "skip", tone: "dim", label: "Not a video" },
                  ]
                : [
                    { key: "write", tone: "run", label: "Shorten", active: true },
                    { key: "keep", tone: "dim", label: "Short enough" },
                    { key: "skip", tone: "dim", label: "Not a video" },
                  ],
              (item) => {
                if (item.file.media_type !== "video") return "skip";
                if (resetTrim) return item.edit.has_backup ? "write" : "keep";
                return (item.file.duration ?? 0) > maxSeconds ? "write" : "keep";
              },
            ),
          );
        }

        if (opId === "find_duplicates") {
          return jsonResponse(
            buildMockOperationPlan(
              scopedItems,
              [{ key: "write", tone: "run", label: "Compare", active: true }],
              () => "write",
            ),
          );
        }

        if (opId === "check_quality") {
          const resolution = Number(settings.resolution ?? 1024);
          const videoResolution = Number(settings.video_resolution ?? 512);
          const minSeconds = Number(settings.min_seconds ?? 0);
          const maxSeconds = Number(settings.max_seconds ?? 10);
          let problem: string | null = null;
          if (
            !Number.isInteger(resolution) ||
            resolution < MIN_QUALITY_RESOLUTION ||
            resolution > MAX_QUALITY_RESOLUTION
          ) {
            problem = `Image resolution must be ${MIN_QUALITY_RESOLUTION} to ${MAX_QUALITY_RESOLUTION} px.`;
          } else if (
            !Number.isInteger(videoResolution) ||
            videoResolution < MIN_QUALITY_RESOLUTION ||
            videoResolution > MAX_QUALITY_RESOLUTION
          ) {
            problem = `Video resolution must be ${MIN_QUALITY_RESOLUTION} to ${MAX_QUALITY_RESOLUTION} px.`;
          } else if (
            !Number.isFinite(minSeconds) ||
            minSeconds < 0 ||
            minSeconds > MAX_QUALITY_CLIP_SECONDS
          ) {
            problem = `Shortest clip must be 0 to ${MAX_QUALITY_CLIP_SECONDS} s.`;
          } else if (
            !Number.isFinite(maxSeconds) ||
            maxSeconds <= 0 ||
            maxSeconds > MAX_QUALITY_CLIP_SECONDS
          ) {
            problem = `Longest clip must be above 0 and at most ${MAX_QUALITY_CLIP_SECONDS} s.`;
          } else if (minSeconds > maxSeconds) {
            problem = "The shortest clip is longer than the longest.";
          }
          return jsonResponse(
            buildMockOperationPlan(
              scopedItems,
              [
                { key: "write", tone: "run", label: "Large enough", active: true },
                { key: "small", tone: "attn", label: "Below the training size", active: true },
                { key: "length", tone: "attn", label: "Clip too short or too long", active: true },
              ],
              (item) => {
                const isVideo = item.file.media_type === "video";
                if (!isVideo && !mockHasExt(item.file.name, MOCK_TRAINER_IMAGE_EXTS))
                  return "small";
                if (item.file.width && item.file.height) {
                  const target = isVideo ? videoResolution : resolution;
                  if (item.file.width * item.file.height < target * target * 0.92) return "small";
                }
                if (
                  isVideo &&
                  item.file.duration !== null &&
                  item.file.duration !== undefined &&
                  (item.file.duration < minSeconds || item.file.duration > maxSeconds)
                ) {
                  return "length";
                }
                return "write";
              },
              { problem },
            ),
          );
        }

        if (opId === "auto_adjust") {
          const reset = Boolean(settings.reset_adjustments);
          return jsonResponse(
            buildMockOperationPlan(
              scopedItems,
              [
                { key: "write", tone: "run", label: reset ? "Reset" : "Adjust", active: true },
                { key: "keep", tone: "dim", label: "Nothing to reset", rare: true },
                {
                  key: "unsupported",
                  tone: "dim",
                  label: "Skip, format not supported",
                  rare: true,
                },
              ],
              (item) => {
                if (!mockHasExt(item.file.name, MOCK_EDITABLE_EXTS)) return "unsupported";
                if (reset && !item.edit.has_backup) return "keep";
                return "write";
              },
            ),
          );
        }

        if (opId === "resize") {
          const resetSize = Boolean(settings.reset_size);
          const megapixels = Number(settings.megapixels ?? 1);
          const multiple = Number(settings.multiple ?? 16);
          const mode = (settings.mode as ResizeMode | undefined) ?? "larger";
          const frameRate =
            settings.frame_rate === null || settings.frame_rate === undefined
              ? null
              : Number(settings.frame_rate);
          const fit: SizeFit = { megapixels, multiple, mode };
          const sources = options.resizeSources;
          let problem: string | null = null;
          if (!resetSize) {
            if (
              !Number.isFinite(megapixels) ||
              megapixels <= 0 ||
              megapixels > MAX_RESIZE_MEGAPIXELS
            ) {
              problem = `Megapixels must be above 0 and at most ${MAX_RESIZE_MEGAPIXELS}.`;
            } else if (
              !Number.isInteger(multiple) ||
              multiple < 1 ||
              multiple > MAX_RESIZE_MULTIPLE
            ) {
              problem = `The pixel multiple must be a whole number from 1 to ${MAX_RESIZE_MULTIPLE}.`;
            }
          }
          let unknownCount = 0;
          const plan = buildMockOperationPlan(
            scopedItems,
            resetSize
              ? [
                  { key: "shrink", tone: "run", label: "Reset to original", active: true },
                  { key: "keep", tone: "dim", label: "Not resized" },
                  {
                    key: "unsupported",
                    tone: "dim",
                    label: "Skip, format not supported",
                    rare: true,
                  },
                ]
              : [
                  { key: "shrink", tone: "run", label: "Shrink", active: true },
                  { key: "grow", tone: "attn", label: "Enlarge", active: true },
                  { key: "grid", tone: "dim", label: "Only trim to the grid", active: true },
                  { key: "fits", tone: "dim", label: "Already fits" },
                  {
                    key: "unsupported",
                    tone: "dim",
                    label: "Skip, format not supported",
                    rare: true,
                  },
                ],
            (item) => {
              const isVideo = mockHasExt(item.file.name, VIDEO_EDIT_EXTENSIONS);
              if (!isVideo && !mockHasExt(item.file.name, IMAGE_EDIT_EXTENSIONS))
                return "unsupported";
              const source = sources?.[item.file.path];
              const unknown = item.edit.has_backup && !sources;
              if (resetSize) {
                const resized = Boolean(source && (source.scale !== 1 || Boolean(source.fit)));
                return resized || unknown ? "shrink" : "keep";
              }
              const width = source?.width ?? item.file.width;
              const height = source?.height ?? item.file.height;
              if (!width || !height || problem !== null) return "unsupported";
              if (unknown) unknownCount += 1;
              const frame = { width, height };
              const stored = source?.fit;
              if (stored && mockSameFit(stored, fit)) {
                const retimed =
                  isVideo && frameRate !== null && frameRate !== (source?.frame_rate ?? null);
                return retimed ? "grid" : "fits";
              }
              const scale = fitScale(frame, fit);
              const scaled = Boolean(source && source.scale !== 1);
              if (scale === 1 && (scaled || (stored && fitScale(frame, stored) !== 1))) {
                const retimed =
                  isVideo && frameRate !== null && frameRate !== (source?.frame_rate ?? null);
                return retimed ? "grid" : "fits";
              }
              const target = fittedSize(frame, fit, isVideo);
              if (!target) return "fits";
              if (
                target.width === frame.width &&
                target.height === frame.height &&
                !stored &&
                !scaled
              ) {
                const retimed =
                  isVideo && frameRate !== null && frameRate !== (source?.frame_rate ?? null);
                return retimed ? "grid" : "fits";
              }
              if (scale === 1) return "grid";
              return scale > 1 ? "grow" : "shrink";
            },
            { problem },
          );
          if (unknownCount > 0) plan.note = "Edited files may differ.";
          return jsonResponse(plan);
        }

        if (opId === "split_video") {
          const mode = String(settings.mode ?? "scenes");
          const longest = Number(settings.longest_seconds ?? 5);
          const interval = Number(settings.interval_seconds ?? 5);
          const shortest = Number(settings.shortest_seconds ?? 1);
          const active = mode === "scenes" ? longest : interval;
          let problem: string | null = null;
          if (folderLeafName(folderPath).toLowerCase() === CLIPS_DIR_NAME) {
            problem = `Cannot split videos inside a ${CLIPS_DIR_NAME} folder.`;
          } else if (
            !Number.isFinite(active) ||
            active < MIN_SPLIT_CLIP_SECONDS ||
            active > MAX_SPLIT_CLIP_SECONDS
          ) {
            problem = `Clip length must be ${MIN_SPLIT_CLIP_SECONDS} to ${MAX_SPLIT_CLIP_SECONDS} s.`;
          } else if (
            !Number.isFinite(shortest) ||
            shortest < 0 ||
            shortest > MAX_SPLIT_CLIP_SECONDS
          ) {
            problem = `Shortest clip must be 0 to ${MAX_SPLIT_CLIP_SECONDS} s.`;
          } else if (shortest > active) {
            problem = "The shortest clip is longer than the clip length.";
          }
          return jsonResponse(
            buildMockOperationPlan(
              scopedItems,
              [
                { key: "write", tone: "run", label: "Split", active: true },
                { key: "skip", tone: "dim", label: "Not a video" },
              ],
              (item) => (mockHasExt(item.file.name, VIDEO_EXTENSIONS) ? "write" : "skip"),
              { problem },
            ),
          );
        }

        if (opId === "watermark") {
          const textEnabled = Boolean(settings.text_enabled);
          const imageEnabled = Boolean(settings.image_enabled);
          const text = String(settings.text ?? "");
          let problem: string | null = null;
          if (folderLeafName(folderPath).toLowerCase() === "watermarked") {
            problem = "Cannot watermark inside a watermarked folder.";
          } else if (!textEnabled && !imageEnabled) {
            problem = "Turn on the text or the image.";
          } else if (textEnabled && !text.trim()) {
            problem = "Enter the watermark text.";
          } else if (textEnabled && mockHasControlChars(text)) {
            problem = "Watermark text cannot contain control characters.";
          } else if (imageEnabled && !watermarkImageAvailable) {
            problem = "Choose a PNG for the watermark.";
          }
          return jsonResponse(
            buildMockOperationPlan(
              scopedItems,
              [
                { key: "write", tone: "run", label: "Mark a copy", active: true },
                {
                  key: "unsupported",
                  tone: "dim",
                  label: "Skip, format not supported",
                  rare: true,
                },
              ],
              (item) => (mockHasExt(item.file.name, MOCK_WATERMARK_EXTS) ? "write" : "unsupported"),
              { problem },
            ),
          );
        }

        if (opId === "strip_metadata") {
          return jsonResponse(
            buildMockOperationPlan(
              scopedItems,
              [
                { key: "write", tone: "run", label: "Strip", active: true },
                { key: "skip", tone: "dim", label: "Nothing to strip" },
              ],
              (item) => (mockHasExt(item.file.name, MOCK_EDITABLE_EXTS) ? "write" : "skip"),
            ),
          );
        }

        if (opId === "comfy_run") {
          const embedded = settings.source !== null && settings.source !== undefined;
          const presetName = String(settings.preset ?? "").trim();
          const presetInfo =
            !embedded && presetName && options.comfyPresets
              ? (options.comfyPresets.find((entry) => entry.name === presetName) ?? null)
              : null;
          const presetMissing =
            !embedded && Boolean(presetName) && options.comfyPresets !== undefined && !presetInfo;
          const generating =
            embedded ||
            settings.mode === "generate" ||
            (settings.mode == null && presetInfo?.generates === true);
          const count = Number(settings.count ?? 1);
          const promptText = String(settings.prompt_text ?? "");
          const namePrefix = String(settings.name_prefix ?? "");

          let problem: string | null = null;
          if (folderLeafName(folderPath).toLowerCase() === STAGING_DIR_NAME) {
            problem = `Cannot run ComfyUI inside a ${STAGING_DIR_NAME} folder.`;
          } else if (options.comfyUnreachable) {
            problem = "ComfyUI is not reachable.";
          } else if (presetMissing) {
            problem = "Choose an available preset.";
          } else if (!embedded && !presetName) {
            problem = "Choose a preset.";
          } else if (generating) {
            if (promptText.includes(COMFY_CAPTION_TOKEN) && presetInfo?.accepts_prompt !== false) {
              problem = `${COMFY_CAPTION_TOKEN} works only when editing files. Remove it from the prompt.`;
            } else if (!Number.isInteger(count) || count < 1 || count > MAX_COMFY_GENERATE_COUNT) {
              problem = `Generations must be 1 to ${MAX_COMFY_GENERATE_COUNT}.`;
            } else {
              problem = mockValidatePrefix(namePrefix);
            }
          }

          if (generating) {
            const makes = Number.isInteger(count) && count > 0 ? count : 0;
            return jsonResponse({
              problem,
              files: scopedItems.map((item) => ({
                name: item.file.name,
                effect: "unused",
                text: "Not used by this run",
              })),
              legend: [],
              action_count: makes,
              makes,
              generates: true,
              verb: null,
              note: null,
            } satisfies OperationPlan);
          }

          const expectedKind = presetInfo?.source_kind ?? "image";
          const overwriteCandidates = Boolean(settings.overwrite_candidates);
          return jsonResponse(
            buildMockOperationPlan(
              scopedItems,
              [
                {
                  key: "write",
                  tone: "run",
                  label: `Process into ${STAGING_DIR_NAME}/`,
                  active: true,
                },
                { key: "keep", tone: "dim", label: "Candidate already waiting" },
                { key: "skip", tone: "dim", label: "Skip, the preset cannot load it" },
              ],
              (item) => {
                if (item.file.media_type !== "gif" && item.file.media_type !== expectedKind)
                  return "skip";
                if (item.candidate.has_candidate && !overwriteCandidates) return "keep";
                return "write";
              },
              { problem },
            ),
          );
        }

        if (opId === "comfy_showcase") {
          const presetName = String(settings.preset ?? "").trim();
          const subjectLoras = Array.isArray(settings.subject_loras)
            ? (settings.subject_loras as string[])
            : [];
          const showcaseItems = Array.isArray(settings.items)
            ? (settings.items as ComfyShowcaseItem[])
            : [];
          const enabledCount = showcaseItems.filter((item) => item.enabled).length;
          const total = enabledCount * subjectLoras.length;
          const presetMissing =
            Boolean(presetName) &&
            options.comfyPresets !== undefined &&
            !options.comfyPresets.some((entry) => entry.name === presetName);

          let problem: string | null;
          if (folderLeafName(folderPath).toLowerCase() === STAGING_DIR_NAME) {
            problem = `Cannot run LoRA showcase inside a ${STAGING_DIR_NAME} folder.`;
          } else if (options.comfyUnreachable) {
            problem = "ComfyUI is not reachable.";
          } else if (presetMissing) {
            problem = "Choose an available preset.";
          } else if (!presetName) {
            problem = "Choose a preset.";
          } else if (subjectLoras.length === 0) {
            problem = "Choose at least one LoRA.";
          } else if (enabledCount === 0) {
            problem = "Turn on at least one item.";
          } else if (total > 200) {
            problem = "At most 200 generations per showcase run.";
          } else if (Boolean(settings.make_sheet) && total > 64) {
            problem = "A showcase sheet can hold at most 64 cells.";
          } else {
            problem = mockValidatePrefix(String(settings.name_prefix ?? ""));
          }

          return jsonResponse({
            problem,
            files: scopedItems.map((item) => ({
              name: item.file.name,
              effect: "unused",
              text: "Not used by this job",
            })),
            legend: [],
            action_count: total,
            makes: total,
            generates: true,
            verb: null,
            note: null,
          } satisfies OperationPlan);
        }
      }
    }

    if (url.pathname === "/api/automation/comfy-process/presets" && method === "GET") {
      return jsonResponse({
        presets: options.comfyPresets ?? [],
        available: !options.comfyUnreachable,
        error: null,
      });
    }

    if (url.pathname === "/api/automation/watermark/image/info" && method === "GET") {
      return jsonResponse({
        available: watermarkImageAvailable,
        width: watermarkImageAvailable ? 40 : 0,
        height: watermarkImageAvailable ? 20 : 0,
        revision: watermarkImageAvailable ? 1 : 0,
      });
    }

    if (url.pathname === "/api/automation/watermark/image" && method === "PUT") {
      watermarkImageAvailable = true;
      return jsonResponse({ available: true, width: 40, height: 20, revision: 1 });
    }

    if (url.pathname === "/api/external/jobs") {
      const jobs = options.externalJobs ?? [];
      return jsonResponse({
        jobs,
        trainers: [],
        active_count: jobs.length,
        revision: nextMockRevision(),
      });
    }

    if (
      url.pathname.startsWith("/api/external/") &&
      url.pathname.includes("/training/") &&
      url.pathname.endsWith("/samples")
    ) {
      return jsonResponse({ samples: [], unit: "step", position: null, available: true });
    }

    if (url.pathname === "/api/jobs") {
      if (method === "DELETE") {
        const deleted = options.jobs?.length ?? 0;
        options.jobs = [];
        return jsonResponse({ deleted_count: deleted });
      }

      const jobs = options.jobs ?? [];
      const activeCount = jobs.filter(
        (job) => job.status === "queued" || job.status === "running",
      ).length;
      return jsonResponse({
        jobs,
        active_count: activeCount,
        total: jobs.length,
        revision: nextMockRevision(),
      });
    }

    if (url.pathname === "/api/jobs/folder-latest") {
      const folderPath = normalizeFolderKey(url.searchParams.get("path"));
      const latest = (options.jobs ?? []).find(
        (job) => normalizeFolderKey(job.folder) === folderPath,
      );
      return jsonResponse(latest ?? null);
    }

    if (url.pathname.startsWith("/api/jobs/") && url.pathname.endsWith("/results")) {
      const jobId = url.pathname.split("/").at(-2) ?? "";
      return jsonResponse({ job_id: jobId, results: options.jobResults?.[jobId] ?? [] });
    }

    if (
      url.pathname.startsWith("/api/jobs/") &&
      url.pathname.endsWith("/cancel") &&
      method === "POST"
    ) {
      const jobId = url.pathname.split("/").at(-2);
      const job = options.jobs?.find(({ id }) => id === jobId);
      return job
        ? jsonResponse({ ...job, status: "cancelled", effective_status: "cancelled" })
        : jsonResponse({ detail: "Job not found" }, 404);
    }

    if (url.pathname === "/api/notifications" && method === "POST") {
      const payload = init?.body
        ? (JSON.parse(String(init.body)) as {
            message?: string;
            variant?: NotificationRecord["variant"];
          })
        : {};
      const record: NotificationRecord = {
        id: `n-${nextMockRevision()}`,
        message: payload.message ?? "",
        variant: payload.variant ?? "success",
        source: "client",
        job_id: null,
        count: 1,
        created_at: new Date().toISOString(),
        read_at: null,
      };
      return jsonResponse(record);
    }

    if (url.pathname === "/api/notifications" || url.pathname === "/api/notifications/read") {
      return jsonResponse({ notifications: options.notifications ?? [] });
    }

    if (url.pathname.endsWith("/resume-workflow") && method === "POST") {
      const jobId = url.pathname.split("/").at(-2);
      const stopped = options.jobs?.find(({ id }) => id === jobId);
      const run = stopped?.workflow_run;
      if (!stopped || !run) return jsonResponse({ detail: "Job not found" }, 404);
      const jobs = (options.jobs ?? [])
        .filter((job) => job.workflow_run?.id === run.id && job.workflow_run.step >= run.step)
        .map((job) => ({
          ...createMockJob(job.folder, job.job_type),
          id: `${job.id}-resumed`,
          settings: job.settings,
          workflow_run: job.workflow_run,
        }));
      return jsonResponse({ jobs });
    }

    if (url.pathname.startsWith("/api/jobs/") && method === "DELETE") {
      return jsonResponse({ deleted_count: 1 });
    }

    return new Response("Not found", { status: 404 });
  });

  /** Returns a function that puts the folder back as it was. */
  const removeFolder = (path: string) => {
    const pathKey = normalizeFolderKey(path);
    const removed = pathKey ? folderResponses[pathKey] : undefined;
    if (pathKey) {
      delete folderResponses[pathKey];
    }
    return () => {
      if (pathKey && removed) folderResponses[pathKey] = removed;
    };
  };

  const renameItem = (folderPath: string, fromName: string, toName: string) => {
    const pathKey = normalizeFolderKey(folderPath);
    const data = pathKey ? folderResponses[pathKey] : undefined;
    const item = data?.items.find((entry) => entry.file.name === fromName);
    if (!pathKey || !data || !item) {
      throw new Error(`No item named ${fromName} in ${folderPath}`);
    }

    const removedPath = item.file.path;
    const since = data.revision;

    item.file.name = toName;
    item.file.path = `${pathKey.replace(/[/\\]+$/, "")}\\${toName}`;
    data.revision = nextMockRevision();

    const report: FolderChangesResponse = {
      full: false,
      revision: data.revision,
      changed: [structuredClone(item)],
      removed: [removedPath],
      stale_subfolders: [],
      orphaned_candidate_count: data.orphaned_candidate_count,
    };
    (folderDeltas[pathKey] ??= []).push({ since, report });
  };

  vi.stubGlobal("fetch", fetchMock);

  /** The calls made to exactly `url` with `method`, oldest first. */
  const requestsTo = (url: string, method = "GET") =>
    fetchMock.mock.calls.filter(
      ([input, init]) => String(input) === url && (init?.method ?? "GET") === method,
    );

  /** A Studio project as it was last saved. */
  const savedStory = (path: string) => stories.get(path)?.project;

  /** Replaces what a project's prompts have been rendered to. */
  const setStudioTakes = (path: string, found: Partial<StudioTakesResponse>) =>
    renderedByPath.set(path, { ...rendered(path), ...found });

  return { fetchMock, requestsTo, removeFolder, renameItem, savedStory, setStudioTakes };
}
