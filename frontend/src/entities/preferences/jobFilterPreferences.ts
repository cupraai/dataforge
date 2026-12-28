import { readStoredJson, writeStoredJson } from "@/shared/lib/storage";
import type { JobHistoryStatus, JobsDialogFilters, JobType } from "@/shared/types";

export type JobFolderFilter = "all" | "current";

export interface JobFilters {
  /** Empty means every type. Kept in `JOB_TYPE_FILTER_OPTIONS` order. */
  jobTypes: JobType[];
  status: JobHistoryStatus | "all";
  folder: JobFolderFilter;
}

export const DEFAULT_JOB_FILTERS: JobFilters = { jobTypes: [], status: "all", folder: "all" };

export const JOB_STATUS_FILTER_OPTIONS: ReadonlyArray<{
  value: JobHistoryStatus | "all";
  title: string;
}> = [
  { value: "all", title: "Any status" },
  { value: "active", title: "Active" },
  { value: "completed", title: "Completed" },
  { value: "failed", title: "Failed" },
  { value: "stopped", title: "Cancelled" },
];

export const JOB_FOLDER_FILTER_OPTIONS: ReadonlyArray<{ value: JobFolderFilter; title: string }> = [
  { value: "all", title: "All folders" },
  { value: "current", title: "Current folder" },
];

// Menu order; parity with JOB_TYPES is checked in jobFilters.test.ts.
export const JOB_TYPE_ORDER = [
  "auto_caption",
  "set_captions",
  "replace_captions",
  "edit_captions",
  "check_caption_rules",
  "verify_captions",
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
] as const satisfies readonly JobType[];

// Local mirror of the saved UI setting, so the drawer opens filtered before the server answers.
const JOB_FILTERS_CACHE_KEY = "jobs-drawer-filters";

function oneOf<T extends string>(
  options: ReadonlyArray<{ value: T }>,
  value: unknown,
  fallback: T,
): T {
  return options.find((option) => option.value === value)?.value ?? fallback;
}

function parseStoredJobFilters(value: unknown): JobFilters | null {
  if (!value || typeof value !== "object") return null;

  const parsed = value as Record<string, unknown>;
  const storedTypes: unknown[] = Array.isArray(parsed.jobTypes) ? parsed.jobTypes : [];
  return {
    jobTypes: JOB_TYPE_ORDER.filter((type) => storedTypes.includes(type)),
    status: oneOf(JOB_STATUS_FILTER_OPTIONS, parsed.status, DEFAULT_JOB_FILTERS.status),
    folder: oneOf(JOB_FOLDER_FILTER_OPTIONS, parsed.folder, DEFAULT_JOB_FILTERS.folder),
  };
}

export function readJobFilters(): JobFilters {
  return readStoredJson(JOB_FILTERS_CACHE_KEY, parseStoredJobFilters, DEFAULT_JOB_FILTERS);
}

export function cacheJobFilters(filters: JobFilters): void {
  writeStoredJson(JOB_FILTERS_CACHE_KEY, filters);
}

/** Runs the server copy through the same parser, so types this build does not know drop out. */
export function jobFiltersFromWire(filters: JobsDialogFilters): JobFilters {
  return (
    parseStoredJobFilters({
      jobTypes: filters.job_types,
      status: filters.status,
      folder: filters.folder,
    }) ?? DEFAULT_JOB_FILTERS
  );
}

export function jobFiltersToWire(filters: JobFilters): JobsDialogFilters {
  return { job_types: filters.jobTypes, status: filters.status, folder: filters.folder };
}
