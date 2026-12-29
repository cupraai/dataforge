import {
  formatDuration,
  isActiveJobStatus,
  jobElapsedSeconds,
  jobRemainingSeconds,
  parseJobTimestamp,
  stepShare,
} from "@/entities/operation/jobs";
import type { Job, JobType } from "@/shared/types";

/** Enough runs to steady the median without reaching back past a model or hardware change. */
const RECENT_RUNS = 5;

/** What decides how fast a run goes: its job type, and for ComfyUI its preset and mode. */
export interface EstimateKey {
  jobType: JobType;
  /** ComfyUI only; other jobs ignore it. */
  preset?: string | null;
  generates?: boolean;
}

function matches(job: Job, { jobType, preset, generates }: EstimateKey): boolean {
  if (job.job_type !== jobType) return false;
  if (jobType !== "comfy_run" && jobType !== "comfy_showcase") return true;
  return (job.workflow ?? "") === (preset ?? "") && job.generates === (generates ?? job.generates);
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** The median seconds per file of the last few completed runs like this one; null without any. */
export function secondsPerFile(jobs: readonly Job[], key: EstimateKey): number | null {
  const rates = jobs
    .filter((job) => job.status === "completed" && job.processed >= 2 && matches(job, key))
    .flatMap((job) => {
      const elapsed = jobElapsedSeconds(job);
      const finishedMs = parseJobTimestamp(job.finished_at) ?? 0;
      return elapsed && elapsed > 0 ? [{ finishedMs, rate: elapsed / job.processed }] : [];
    })
    .sort((a, b) => b.finishedMs - a.finishedMs)
    .slice(0, RECENT_RUNS)
    .map(({ rate }) => rate);
  return rates.length > 0 ? median(rates) : null;
}

/** What is left of a job ahead in the queue; null when nothing says how fast it goes. */
function remainingSeconds(job: Job, jobs: readonly Job[], nowMs: number): number | null {
  const share = job.status === "running" ? stepShare(job) : null;
  if (share !== null) {
    const live = jobRemainingSeconds(job, nowMs);
    if (live !== null) return live;
  }
  const left = Math.max(0, job.total - job.processed - (share ?? 0));
  const startedMs = parseJobTimestamp(job.started_at);
  // A running job's own pace beats history once it has done a file.
  if (job.status === "running" && startedMs !== null && job.processed > 0) {
    return (((nowMs - startedMs) / 1000) * left) / job.processed;
  }
  const rate = secondsPerFile(jobs, {
    jobType: job.job_type,
    preset: job.workflow,
    generates: job.generates,
  });
  return rate === null ? null : rate * left;
}

/**
 * Seconds until a run of `files` files would finish, counting the jobs it queues behind. Null
 * when this run or any job ahead has no history to go by.
 */
export function estimateSeconds(
  jobs: readonly Job[],
  key: EstimateKey,
  files: number,
  ahead: readonly Job[],
  nowMs = Date.now(),
): number | null {
  const rate = secondsPerFile(jobs, key);
  if (rate === null || files <= 0) return null;
  let total = rate * files;
  for (const job of ahead) {
    if (!isActiveJobStatus(job.status)) continue;
    const left = remainingSeconds(job, jobs, nowMs);
    if (left === null) return null;
    total += left;
  }
  return total;
}

/** Seconds a run of `files` like `key` would take; with `ahead`, until it would finish. */
export type JobEstimator = (key: EstimateKey, files: number, ahead?: boolean) => number | null;

/** "about 12 min", for the dialog's scope row. */
export function estimateLabel(seconds: number | null): string | undefined {
  return seconds === null ? undefined : `about ${formatDuration(seconds)}`;
}
