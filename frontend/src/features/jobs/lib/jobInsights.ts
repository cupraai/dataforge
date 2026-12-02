import { formatCount, formatModifiedAt, formatRelativeTime } from "@/shared/lib/format";
import { trainingModelLabel } from "@/features/automation/lib/training";
import type { Job, TrainingModel } from "@/shared/types";
import { cancelledCountFromStats, failedCountFromStats, SKIPPED_STATUSES } from "./jobFileResults";
import { isUnseenJob, jobFinishedMs } from "./jobSeen";
import {
  isActiveJobStatus,
  isTerminalJobStatus,
  jobElapsedSeconds,
  parseJobTimestamp,
} from "./jobs";

export interface JobOutcomeMix {
  done: number;
  skipped: number;
  failed: number;
  /** Files a cancel left unrun, the interrupted one included. */
  notRun: number;
}

function stat(job: Job, key: string): number {
  return job.stats?.[key] ?? 0;
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${formatCount(count)} ${count === 1 ? one : many}`;
}

export function jobUnitWord(job: Job, count: number): string {
  const [one, many] =
    job.job_type === "train_lora"
      ? ["step", "steps"]
      : job.generates
        ? ["generation", "generations"]
        : ["file", "files"];
  return count === 1 ? one : many;
}

/** Per-file outcome from counters; `done` is the remainder, as sub-stats would double count. */
export function jobOutcomeMix(job: Job): JobOutcomeMix | null {
  if (!isTerminalJobStatus(job.status) || job.job_type === "train_lora") return null;

  const failed = failedCountFromStats(job.stats);
  const notRun = cancelledCountFromStats(job.stats);
  const skipped = Object.entries(job.stats ?? {})
    .filter(([key]) => SKIPPED_STATUSES.has(key))
    .reduce((total, [, count]) => total + (count || 0), 0);
  // Some jobs count the interrupted file as processed; it is already in `notRun`.
  const reached = job.total > 0 ? Math.min(job.processed, job.total - notRun) : job.processed;
  const done = Math.max(0, reached - failed - skipped);

  if (done + skipped + failed + notRun === 0) return null;
  return { done, skipped, failed, notRun };
}

/** The one fact beyond the file mix; a clean result only for a completed scan. */
export function jobHeadline(job: Job): string | null {
  if (!isTerminalJobStatus(job.status)) return null;
  const completed = job.status === "completed";

  switch (job.job_type) {
    case "find_duplicates": {
      const duplicates = stat(job, "duplicate");
      if (duplicates === 0) return completed ? "No duplicates found" : null;
      return `${plural(duplicates, "duplicate")} in ${plural(stat(job, "group"), "group")}`;
    }
    case "check_quality": {
      const flagged = stat(job, "flagged");
      if (flagged === 0) return completed ? "No quality problems found" : null;
      const unusable = stat(job, "unusable");
      const files = `${plural(flagged, "file")} flagged`;
      return unusable > 0 ? `${files}, ${unusable} with errors` : files;
    }
    case "verify_captions":
    case "check_caption_rules": {
      const issues = stat(job, "issues_found");
      if (issues === 0) return completed ? "No caption issues found" : null;
      return `${plural(issues, "caption")} flagged`;
    }
    default:
      return null;
  }
}

function formatRate(secondsPerUnit: number, unit: string): string {
  if (secondsPerUnit >= 10) return `${Math.round(secondsPerUnit)} s/${unit}`;
  if (secondsPerUnit >= 1) return `${secondsPerUnit.toFixed(1)} s/${unit}`;
  return `${Math.round(1 / secondsPerUnit)} ${unit}s/s`;
}

/** How fast the finished run went: training's own step speed, otherwise wall clock per unit. */
export function jobThroughputLabel(job: Job): string | null {
  if (!isTerminalJobStatus(job.status)) return null;

  if (job.job_type === "train_lora") {
    const speedMs = stat(job, "speed_ms_per_step");
    return speedMs > 0 ? formatRate(speedMs / 1000, "step") : null;
  }

  const elapsed = jobElapsedSeconds(job);
  if (elapsed === null || elapsed <= 0 || job.processed < 2) return null;
  return formatRate(elapsed / job.processed, jobUnitWord(job, 1));
}

export interface JobWorkflow {
  /** What kind of recipe it was, e.g. "Workflow" or "Template". */
  kind: string;
  name: string;
  /** Edited for this run only, so it differs from the file of that name. */
  edited: boolean;
}

/** The ComfyUI preset or training template a run was built from, or null for other jobs. */
export function jobWorkflow(job: Job): JobWorkflow | null {
  if (!job.workflow) return null;

  switch (job.job_type) {
    case "comfy_run":
    case "comfy_showcase":
      return { kind: "Workflow", name: job.workflow, edited: false };
    case "train_lora":
      return {
        kind: "Template",
        name: trainingModelLabel(job.workflow as TrainingModel),
        edited: job.workflow_edited,
      };
    default:
      return null;
  }
}

export interface JobWhen {
  label: string;
  /** The absolute time, for a tooltip. */
  title: string | null;
}

/** "Finished 5 minutes ago", or when it started while it runs. */
export function jobWhenLabel(job: Job, nowMs = Date.now()): JobWhen | null {
  const finishedMs = jobFinishedMs(job);
  const startedMs = parseJobTimestamp(job.started_at);
  const [verb, ms] =
    finishedMs !== null
      ? ["Finished", finishedMs]
      : job.status === "queued" || startedMs === null
        ? ["Queued", parseJobTimestamp(job.created_at)]
        : ["Started", startedMs];
  if (ms === null) return null;

  const iso = new Date(ms).toISOString();
  const relative = formatRelativeTime(iso, nowMs);
  return relative ? { label: `${verb} ${relative}`, title: formatModifiedAt(iso) } : null;
}

export type JobSectionId =
  | "running"
  | "queued"
  | "new"
  | "today"
  | "yesterday"
  | "week"
  | "month"
  | "earlier";

export interface JobSection {
  id: JobSectionId;
  label: string;
  jobs: Job[];
}

const SECTION_LABELS: Record<JobSectionId, string> = {
  running: "Running",
  queued: "Queued",
  new: "New",
  today: "Today",
  yesterday: "Yesterday",
  week: "Last week",
  month: "Last month",
  earlier: "Earlier",
};

const SECTION_ORDER: readonly JobSectionId[] = [
  "running",
  "queued",
  "new",
  "today",
  "yesterday",
  "week",
  "month",
  "earlier",
];

function startOfDay(ms: number, daysBack = 0, monthsBack = 0): number {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - daysBack);
  date.setMonth(date.getMonth() - monthsBack);
  return date.getTime();
}

/** Buckets jobs for the drawer, keeping the given order inside each bucket. */
export function groupJobsForDrawer(
  jobs: readonly Job[],
  seenAtMs: number,
  nowMs = Date.now(),
): JobSection[] {
  const today = startOfDay(nowMs);
  const yesterday = startOfDay(nowMs, 1);
  // Rolling, so the sections do not empty out on a Monday or the first of a month.
  const lastWeek = startOfDay(nowMs, 7);
  const lastMonth = startOfDay(nowMs, 0, 1);
  const buckets = new Map<JobSectionId, Job[]>(SECTION_ORDER.map((id) => [id, []]));

  for (const job of jobs) {
    const time = jobFinishedMs(job) ?? parseJobTimestamp(job.created_at) ?? 0;
    const id: JobSectionId =
      job.status === "queued"
        ? "queued"
        : isActiveJobStatus(job.status)
          ? "running"
          : isUnseenJob(job, seenAtMs)
            ? "new"
            : time >= today
              ? "today"
              : time >= yesterday
                ? "yesterday"
                : time >= lastWeek
                  ? "week"
                  : time >= lastMonth
                    ? "month"
                    : "earlier";
    buckets.get(id)!.push(job);
  }

  // Queued jobs read in the order they will start, oldest first.
  buckets
    .get("queued")!
    .sort(
      (a, b) => (parseJobTimestamp(a.created_at) ?? 0) - (parseJobTimestamp(b.created_at) ?? 0),
    );

  return SECTION_ORDER.map((id) => ({
    id,
    label: SECTION_LABELS[id],
    jobs: buckets.get(id)!,
  })).filter((section) => section.jobs.length > 0);
}
