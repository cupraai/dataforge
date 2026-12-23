import { formatCount, formatModifiedAt, formatRelativeTime } from "@/shared/lib/format";
import type { Job, JobType } from "@/shared/types";
import { cancelledCountFromStats, failedCountFromStats, SKIPPED_STATUSES } from "./jobFileResults";
import { isUnseenJob, jobFinishedMs } from "./jobSeen";
import {
  isActiveJobStatus,
  isTerminalJobStatus,
  jobElapsedSeconds,
  parseJobTimestamp,
} from "./jobs";

function skippedCountFromStats(stats: Record<string, number> | undefined): number {
  return Object.entries(stats ?? {})
    .filter(([key]) => SKIPPED_STATUSES.has(key))
    .reduce((total, [, count]) => total + (count || 0), 0);
}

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
  const [one, many] = job.generates ? ["generation", "generations"] : ["file", "files"];
  return count === 1 ? one : many;
}

/** Per-file outcome from counters; `done` is the remainder, as sub-stats would double count. */
export function jobOutcomeMix(job: Job): JobOutcomeMix | null {
  if (!isTerminalJobStatus(job.status)) return null;

  const failed = failedCountFromStats(job.stats);
  const notRun = cancelledCountFromStats(job.stats);
  const skipped = skippedCountFromStats(job.stats);
  // Some jobs count the interrupted file as processed; it is already in `notRun`.
  const reached = job.total > 0 ? Math.min(job.processed, job.total - notRun) : job.processed;
  const done = Math.max(0, reached - failed - skipped);

  if (done + skipped + failed + notRun === 0) return null;
  return { done, skipped, failed, notRun };
}

/** The outcome of a finished job, or a running one's so far with the rest still to come. */
export function jobMix(job: Job): JobOutcomeMix | null {
  if (job.status !== "running") return jobOutcomeMix(job);
  if (job.total <= 0) return null;

  const failed = failedCountFromStats(job.stats);
  const skipped = skippedCountFromStats(job.stats);
  const reached = Math.min(job.processed, job.total);
  return {
    done: Math.max(0, reached - failed - skipped),
    skipped,
    failed,
    notRun: Math.max(0, job.total - Math.max(reached, failed + skipped)),
  };
}

export type JobStateTone = "active" | "warning" | "danger" | "muted";

/** The word at the end of a card's title row. */
export function jobState(job: Job): { label: string; tone: JobStateTone } {
  const status = job.effective_status;
  if (status === "queued") return { label: "Queued", tone: "muted" };
  if (status === "running") return { label: "Running", tone: "active" };
  if (status === "cancelled") return { label: "Cancelled", tone: "muted" };
  if (status === "failed") return { label: "Failed", tone: "danger" };
  if (status === "interrupted") return { label: "Interrupted", tone: "danger" };

  const failed = failedCountFromStats(job.stats);
  if (failed > 0) return { label: `${formatCount(failed)} failed`, tone: "warning" };
  if (job.warning) return { label: "Warnings", tone: "warning" };
  return { label: "Done", tone: "muted" };
}

/** What a job did to the files it finished: the noun it counts, and the verb. */
const DONE_WORDS: Record<JobType, readonly ["file" | "caption", string]> = {
  auto_caption: ["file", "captioned"],
  set_captions: ["file", "captioned"],
  replace_captions: ["caption", "changed"],
  edit_captions: ["caption", "rewritten"],
  check_caption_rules: ["caption", "checked"],
  verify_captions: ["caption", "checked"],
  find_duplicates: ["file", "compared"],
  check_quality: ["file", "checked"],
  auto_adjust: ["file", "adjusted"],
  resize: ["file", "resized"],
  trim_video: ["file", "shortened"],
  split_video: ["file", "split"],
  watermark: ["file", "marked"],
  batch_rename: ["file", "renamed"],
  strip_metadata: ["file", "stripped"],
  backup_captions: ["caption", "copied"],
  restore_captions: ["caption", "restored"],
  comfy_run: ["file", "processed"],
  comfy_showcase: ["file", "made"],
};

/** "19 files resized, 9 skipped", or what a check found. */
export function jobOutcomeSentence(job: Job): string {
  const mix = jobOutcomeMix(job);
  const [noun, verb] = DONE_WORDS[job.job_type];
  const headline = jobHeadline(job);
  const parts: string[] = [];
  if (headline) parts.push(headline);
  else if (mix && mix.done > 0) {
    parts.push(`${plural(mix.done, noun)} ${job.generates ? "made" : verb}`);
  }
  if (mix) {
    // The first count names what it counts.
    const add = (count: number, word: string) => {
      if (count > 0) {
        parts.push(`${parts.length > 0 ? formatCount(count) : plural(count, "file")} ${word}`);
      }
    };
    add(mix.skipped, "skipped");
    add(mix.failed, "failed");
    add(mix.notRun, "not run");
  }
  return parts.length > 0 ? parts.join(", ") : "Nothing was changed";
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

/** How fast the finished run went, as wall clock per unit. */
export function jobThroughputLabel(job: Job): string | null {
  if (!isTerminalJobStatus(job.status)) return null;

  const elapsed = jobElapsedSeconds(job);
  if (elapsed === null || elapsed <= 0 || job.processed < 2) return null;
  return formatRate(elapsed / job.processed, jobUnitWord(job, 1));
}

/** The ComfyUI preset a run was built from, or null for other jobs. */
export function jobWorkflow(job: Job): string | null {
  if (job.job_type !== "comfy_run" && job.job_type !== "comfy_showcase") return null;
  return job.workflow || null;
}

export interface JobWhen {
  label: string;
  /** The absolute time, for a tooltip. */
  title: string | null;
}

/** "5 minutes ago" once finished, else when it started or was queued. */
export function jobWhenLabel(job: Job, nowMs = Date.now()): JobWhen | null {
  const finishedMs = jobFinishedMs(job);
  const startedMs = parseJobTimestamp(job.started_at);
  const [verb, ms] =
    finishedMs !== null
      ? ["", finishedMs]
      : job.status === "queued" || startedMs === null
        ? ["queued ", parseJobTimestamp(job.created_at)]
        : ["started ", startedMs];
  if (ms === null) return null;

  const iso = new Date(ms).toISOString();
  const relative = formatRelativeTime(iso, nowMs);
  return relative ? { label: `${verb}${relative}`, title: formatModifiedAt(iso) } : null;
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
