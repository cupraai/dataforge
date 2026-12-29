import type { AppIcon } from "@/shared/icons";
import type { Job, JobStatus, JobType } from "@/shared/types";
import { foldersMatch } from "@/shared/lib/folderPath";
import { JOB_DEFINITIONS } from "./definitions/registry";
import { jobTypeIconFor, jobTypeLabelFor } from "./jobMeta";

export function jobTypeLabel(job: Job): string {
  return jobTypeLabelFor(job.job_type);
}

/** "Dataset prep · step 2 of 4" for a job queued by a workflow, else null. */
export function workflowRunLabel(job: Pick<Job, "workflow_run">): string | null {
  const run = job.workflow_run;
  return run ? `${run.name} · step ${run.step} of ${run.steps}` : null;
}

export function jobIcon(job: Job): AppIcon {
  return jobTypeIconFor(job.job_type);
}

function compareJobRecency(a: Job, b: Job): number {
  const aCreated = Date.parse(a.created_at);
  const bCreated = Date.parse(b.created_at);
  const aTime = Number.isNaN(aCreated) ? 0 : aCreated;
  const bTime = Number.isNaN(bCreated) ? 0 : bCreated;
  return bTime - aTime;
}

export function selectFolderJob(
  jobs: Job[],
  folderPath: string | undefined,
  jobType?: JobType,
): Job | null {
  if (!folderPath) return null;

  const folderJobs = jobs.filter(
    (job) => foldersMatch(job.folder, folderPath) && (!jobType || job.job_type === jobType),
  );
  if (folderJobs.length === 0) return null;

  // The running job is what the folder is doing; between jobs, the next to start.
  const running = folderJobs.filter((job) => job.status === "running");
  if (running.length > 0) return newestJob(running);
  const queued = queuedFolderJobs(folderJobs, folderPath);
  if (queued.length > 0) return queued[0];
  return newestJob(folderJobs);
}

function newestJob(jobs: Job[]): Job {
  return jobs.reduce((latest, job) => (compareJobRecency(latest, job) > 0 ? job : latest));
}

/** Where a queued job stands in its folder's queue: 1 starts next. */
export interface QueueSpot {
  position: number;
  /** The job right ahead of it, running or queued; null when that job is not listed. */
  waitsFor: Job | null;
}

export function queueSpot(job: Job, jobs: readonly Job[]): QueueSpot | null {
  if (job.status !== "queued") return null;
  const queued = queuedFolderJobs(jobs, job.folder);
  const index = queued.findIndex((entry) => entry.id === job.id);
  if (index === -1) return null;
  const running = jobs.find(
    (entry) => entry.status === "running" && foldersMatch(entry.folder, job.folder),
  );
  return {
    position: index + 1,
    waitsFor: index > 0 ? queued[index - 1] : (running ?? null),
  };
}

/** The folder's jobs waiting to start, in the order the server starts them. */
export function queuedFolderJobs(jobs: readonly Job[], folderPath: string | undefined): Job[] {
  if (!folderPath) return [];
  return jobs
    .filter((job) => job.status === "queued" && foldersMatch(job.folder, folderPath))
    .sort((a, b) => compareJobRecency(b, a));
}

/** Earlier runs for the same folder and type stay: the server keeps them as history too. */
export function upsertJob(jobs: Job[], job: Job): Job[] {
  const index = jobs.findIndex((entry) => entry.id === job.id);
  if (index === -1) return [job, ...jobs];

  const merged = [...jobs];
  merged[index] = job;
  return merged;
}

export function isActiveJobStatus(status: JobStatus): boolean {
  return status === "queued" || status === "running";
}

export function isTerminalJobStatus(status: JobStatus): boolean {
  return (
    status === "completed" ||
    status === "failed" ||
    status === "cancelled" ||
    status === "interrupted"
  );
}

export function jobShowsErrorState(job: Job): boolean {
  return job.effective_status === "failed" || job.effective_status === "interrupted";
}

export function jobShowsWarningState(job: Job): boolean {
  return jobWarningMessage(job) !== null;
}

export function jobErrorMessage(job: Job): string | null {
  return job.error ?? null;
}

export function jobWarningMessage(job: Job): string | null {
  return job.warning ?? null;
}

export interface StepProgressState {
  step?: number | null;
  steps?: number | null;
  seconds_per_step?: number | null;
  step_updated_at?: string | null;
  step_remaining_seconds?: number | null;
  step_item_seconds?: number | null;
}

/** Fraction of the active item's sampling steps finished (0..1), or null outside sampling. */
export function stepShare(state: StepProgressState): number | null {
  if (state.step == null || !state.steps || state.steps <= 0) return null;
  return Math.min(1, Math.max(0, state.step / state.steps));
}

/** Remaining sampling seconds for the active item, smoothed between steps; null without pace. */
export function stepRemainingSeconds(state: StepProgressState, nowMs = Date.now()): number | null {
  if (state.step == null || !state.steps || state.steps <= 0) return null;
  const pace = state.seconds_per_step && state.seconds_per_step > 0 ? state.seconds_per_step : null;
  const hasExplicitRemaining =
    state.step_remaining_seconds != null && state.step_remaining_seconds >= 0;
  if (pace === null && !hasExplicitRemaining) return null;

  const remainingSteps = Math.max(0, state.steps - state.step);
  if (remainingSteps <= 0) return 0;

  const baseRemaining = hasExplicitRemaining
    ? state.step_remaining_seconds!
    : remainingSteps * pace!;
  const updatedMs = parseJobTimestamp(state.step_updated_at);
  const elapsedSinceStep = updatedMs !== null ? Math.max(0, (nowMs - updatedMs) / 1000) : 0;
  // Smooth through the step in flight without dropping past the remaining full steps.
  const stepCap = pace ?? baseRemaining / remainingSteps;
  const stepProgress = Math.min(elapsedSinceStep, stepCap);
  return Math.max(0, baseRemaining - stepProgress);
}

export function progressPercent(job: Job): number {
  if (!job.total) return 0;
  const share = job.status === "running" ? (stepShare(job) ?? 0) : 0;
  return Math.min(100, Math.round(((job.processed + share) / job.total) * 100));
}

const FAST_ITEM_SECONDS = 0.25;
const FAST_BATCH_MAX_SECONDS_PER_ITEM = 1.5;
const SLOW_ITEM_MIN_SECONDS = 3;

export interface JobTimingTracker {
  jobId: string;
  lastProcessed: number;
  lastSampleMs: number;
  slowItems: number;
  recentFastStreak: number;
}

export function createJobTimingTracker(jobId: string): JobTimingTracker {
  return {
    jobId,
    lastProcessed: 0,
    lastSampleMs: 0,
    slowItems: 0,
    recentFastStreak: 0,
  };
}

export function classifyProcessedBatch(
  deltaProcessed: number,
  elapsedMs: number,
): { slow: number; fast: number } {
  if (deltaProcessed <= 0) {
    return { slow: 0, fast: 0 };
  }

  const elapsedSeconds = elapsedMs / 1000;
  const secondsPerItem = elapsedSeconds / deltaProcessed;

  if (secondsPerItem < FAST_BATCH_MAX_SECONDS_PER_ITEM) {
    return { slow: 0, fast: deltaProcessed };
  }

  if (deltaProcessed === 1 && elapsedSeconds >= SLOW_ITEM_MIN_SECONDS) {
    return { slow: 1, fast: 0 };
  }

  const baselineSeconds = deltaProcessed * FAST_BATCH_MAX_SECONDS_PER_ITEM;
  const excessSeconds = Math.max(0, elapsedSeconds - baselineSeconds);
  const slowItems = Math.min(
    deltaProcessed,
    Math.max(1, Math.round(excessSeconds / SLOW_ITEM_MIN_SECONDS)),
  );

  return { slow: slowItems, fast: deltaProcessed - slowItems };
}

export function updateJobTimingTracker(
  tracker: JobTimingTracker,
  job: Job,
  nowMs: number,
): JobTimingTracker {
  if (tracker.jobId !== job.id) {
    return createJobTimingTracker(job.id);
  }

  const processed = job.processed;
  if (tracker.lastSampleMs === 0) {
    return { ...tracker, lastSampleMs: nowMs, lastProcessed: processed };
  }

  if (processed <= tracker.lastProcessed) {
    return tracker;
  }

  const deltaProcessed = processed - tracker.lastProcessed;
  const elapsedMs = nowMs - tracker.lastSampleMs;
  const batch = classifyProcessedBatch(deltaProcessed, elapsedMs);

  return {
    ...tracker,
    lastProcessed: processed,
    lastSampleMs: nowMs,
    slowItems: tracker.slowItems + batch.slow,
    recentFastStreak: batch.slow > 0 ? 0 : tracker.recentFastStreak + batch.fast,
  };
}

function timingSplitFor(type: JobType) {
  return JOB_DEFINITIONS[type].timingSplit;
}

export function jobTimingCounts(job: Job): { fast: number; slow: number } {
  const split = timingSplitFor(job.job_type);
  const stats = job.stats ?? {};
  const total = (keys: readonly string[] = []) =>
    keys.reduce((sum, key) => sum + (stats[key] ?? 0), 0);

  return { slow: total(split?.slow), fast: total(split?.fast) };
}

function estimateSlowRemainingFraction(
  job: Job,
  counts: { fast: number; slow: number },
  tracker: JobTimingTracker | null | undefined,
): number {
  const processed = job.processed;
  if (processed <= 0) {
    return 0;
  }

  const trackedSlow = tracker?.slowItems ?? 0;
  const slowCompleted = Math.max(counts.slow, trackedSlow);
  const fastCompleted = counts.fast > 0 ? counts.fast : Math.max(0, processed - slowCompleted);

  if (tracker && tracker.recentFastStreak >= 3) {
    const globalSlowFraction = slowCompleted / processed;
    return Math.min(globalSlowFraction, 0.05);
  }

  if (slowCompleted > 0) {
    const globalSlowFraction = slowCompleted / processed;

    if (globalSlowFraction < 0.25 && fastCompleted > slowCompleted) {
      return 1;
    }

    return globalSlowFraction;
  }

  return 0.5;
}

/** Interrupted-job SQLite timestamps are "YYYY-MM-DD HH:MM:SS" with no zone; treat them as UTC. */
export function parseJobTimestamp(value: string | null | undefined): number | null {
  if (!value) return null;

  const hasZone = /([zZ]|[+-]\d{2}:?\d{2})$/.test(value);
  const parsed = Date.parse(hasZone ? value : `${value.replace(" ", "T")}Z`);
  return Number.isNaN(parsed) ? null : parsed;
}

export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds));

  if (seconds < 60) {
    return seconds <= 1 ? "1s" : `${seconds}s`;
  }

  const totalMinutes = Math.ceil(seconds / 60);
  if (totalMinutes < 60) {
    return totalMinutes === 1 ? "1 min" : `${totalMinutes} min`;
  }

  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (minutes === 0) {
    return hours === 1 ? "1 hr" : `${hours} hr`;
  }

  return `${hours} hr ${minutes} min`;
}

export function trainingRemainingTimeLabel(
  step: number,
  totalSteps: number | null | undefined,
  secondsPerStep: number | null | undefined,
): string {
  if (!totalSteps || totalSteps <= 0 || !secondsPerStep || secondsPerStep <= 0) {
    return "Estimating...";
  }

  const remainingSteps = totalSteps - step;
  if (remainingSteps <= 0) {
    return "<1 min left";
  }

  const remainingSeconds = remainingSteps * secondsPerStep;
  if (remainingSeconds <= 60) {
    return "<1 min left";
  }

  return `~${formatDuration(remainingSeconds)} left`;
}

function jobStepRemainingSeconds(
  job: Job,
  share: number,
  nowMs: number,
  tracker?: JobTimingTracker | null,
): number | null {
  const remainingItems = job.total - job.processed;
  if (remainingItems <= 0) {
    return 0;
  }

  const futureItems = remainingItems - 1;
  const currentStepLeft = stepRemainingSeconds(job, nowMs);
  const samplingPerItem =
    job.step_item_seconds && job.step_item_seconds > 0
      ? job.step_item_seconds
      : job.steps && job.steps > 0 && job.seconds_per_step && job.seconds_per_step > 0
        ? job.steps * job.seconds_per_step
        : null;

  const counts = jobTimingCounts(job);
  const trackedSlow = tracker?.slowItems ?? 0;
  const slowCompleted = Math.max(counts.slow, trackedSlow);

  if (slowCompleted < 1) {
    if (currentStepLeft === null || samplingPerItem === null) {
      return null;
    }
    return Math.ceil(currentStepLeft + futureItems * samplingPerItem);
  }

  const startedMs = parseJobTimestamp(job.started_at) ?? parseJobTimestamp(job.created_at);
  const updatedMs = parseJobTimestamp(job.step_updated_at);
  const anchorMs = updatedMs !== null ? Math.max(startedMs ?? 0, updatedMs) : nowMs;
  const elapsedAtStep = startedMs !== null ? Math.max(1, (anchorMs - startedMs) / 1000) : null;
  const fastCompleted = counts.fast > 0 ? counts.fast : Math.max(0, job.processed - slowCompleted);
  // Weight item progress by pass timing when passes run at different step speeds.
  const timeShare =
    job.step_remaining_seconds != null &&
    job.step_remaining_seconds >= 0 &&
    samplingPerItem !== null &&
    samplingPerItem > 0
      ? Math.min(1, Math.max(0, 1 - job.step_remaining_seconds / samplingPerItem))
      : share;
  const effectiveSlowDone = slowCompleted + timeShare;
  const wallSlowRate =
    elapsedAtStep !== null
      ? Math.max(effectiveSlowDone, elapsedAtStep - fastCompleted * FAST_ITEM_SECONDS) /
        effectiveSlowDone
      : null;

  const elapsedSinceStep = updatedMs !== null ? Math.max(0, (nowMs - updatedMs) / 1000) : 0;
  const stepDuration =
    job.seconds_per_step && job.seconds_per_step > 0
      ? job.seconds_per_step
      : wallSlowRate !== null && job.steps && job.steps > 0
        ? wallSlowRate / job.steps
        : 0;
  const stepProgress = Math.min(elapsedSinceStep, stepDuration);
  const wallCurrentLeft =
    wallSlowRate !== null ? Math.max(0, wallSlowRate * (1 - timeShare) - stepProgress) : null;
  const currentLeft =
    currentStepLeft !== null && wallCurrentLeft !== null
      ? Math.max(currentStepLeft, wallCurrentLeft)
      : (currentStepLeft ?? wallCurrentLeft);

  if (currentLeft === null) {
    return null;
  }
  if (futureItems <= 0) {
    return Math.ceil(currentLeft);
  }

  const futureSlowRate =
    wallSlowRate !== null && samplingPerItem !== null
      ? Math.max(wallSlowRate, samplingPerItem)
      : (wallSlowRate ?? samplingPerItem);
  if (futureSlowRate === null) {
    return Math.ceil(currentLeft);
  }

  const slowRemainingFraction = estimateSlowRemainingFraction(job, counts, tracker);
  const estimatedSlowFuture = futureItems * slowRemainingFraction;
  const estimatedFastFuture = futureItems - estimatedSlowFuture;
  return Math.ceil(
    currentLeft + estimatedFastFuture * FAST_ITEM_SECONDS + estimatedSlowFuture * futureSlowRate,
  );
}

export function jobRemainingSeconds(
  job: Job,
  nowMs = Date.now(),
  tracker?: JobTimingTracker | null,
): number | null {
  if (!isActiveJobStatus(job.status) || job.status === "queued") {
    return null;
  }

  if (!job.total || job.total <= 0) {
    return null;
  }

  const share = stepShare(job);
  if (share !== null) {
    return jobStepRemainingSeconds(job, share, nowMs, tracker);
  }

  if (job.processed <= 0) {
    return null;
  }

  const remainingItems = job.total - job.processed;
  if (remainingItems <= 0) {
    return 0;
  }

  const startedMs = parseJobTimestamp(job.started_at) ?? parseJobTimestamp(job.created_at);
  if (startedMs === null) {
    return null;
  }

  const elapsedSeconds = Math.max(1, (nowMs - startedMs) / 1000);
  const steadyRateSeconds = Math.ceil(remainingItems * (elapsedSeconds / job.processed));
  if (JOB_DEFINITIONS[job.job_type].steadyRate) {
    return steadyRateSeconds;
  }

  const counts = jobTimingCounts(job);
  const trackedSlow = tracker?.slowItems ?? 0;
  const slowCompleted = Math.max(counts.slow, trackedSlow);

  if (slowCompleted < 1) {
    const noCounts = counts.fast + counts.slow === 0 && trackedSlow < 1;
    return noCounts || timingSplitFor(job.job_type)?.fastIsWork ? steadyRateSeconds : null;
  }

  const fastCompleted = counts.fast > 0 ? counts.fast : Math.max(0, job.processed - slowCompleted);
  const adjustedElapsed = Math.max(
    slowCompleted,
    elapsedSeconds - fastCompleted * FAST_ITEM_SECONDS,
  );
  const slowRate = adjustedElapsed / slowCompleted;
  const slowRemainingFraction = estimateSlowRemainingFraction(job, counts, tracker);
  const estimatedSlowRemaining = remainingItems * slowRemainingFraction;
  const estimatedFastRemaining = remainingItems - estimatedSlowRemaining;

  return Math.ceil(estimatedFastRemaining * FAST_ITEM_SECONDS + estimatedSlowRemaining * slowRate);
}

export function jobRemainingTimeLabel(
  job: Job,
  nowMs = Date.now(),
  tracker?: JobTimingTracker | null,
): string | null {
  if (!isActiveJobStatus(job.status)) {
    return null;
  }

  if (job.status === "queued") {
    return null;
  }

  const remainingSeconds = jobRemainingSeconds(job, nowMs, tracker);
  if (remainingSeconds === null) {
    return "Estimating...";
  }

  if (remainingSeconds <= 1) {
    return "<1 min left";
  }

  return `~${formatDuration(remainingSeconds)} left`;
}

export function formatElapsed(totalSeconds: number): string {
  const seconds = Math.round(Math.max(0, totalSeconds));

  if (seconds < 1) {
    return "<1s";
  }

  if (seconds < 60) {
    return `${seconds}s`;
  }

  if (seconds < 3600) {
    const minutes = Math.floor(seconds / 60);
    const restSeconds = seconds % 60;
    return restSeconds === 0 ? `${minutes} min` : `${minutes} min ${restSeconds}s`;
  }

  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return minutes === 0 ? `${hours} hr` : `${hours} hr ${minutes} min`;
}

export function jobElapsedSeconds(job: Job): number | null {
  if (!isTerminalJobStatus(job.status)) {
    return null;
  }

  const finishedMs = parseJobTimestamp(job.finished_at);
  if (finishedMs === null) {
    return null;
  }

  const startedMs = parseJobTimestamp(job.started_at) ?? parseJobTimestamp(job.created_at);
  if (startedMs === null) {
    return null;
  }

  return Math.max(0, (finishedMs - startedMs) / 1000);
}

export function jobElapsedTimeLabel(job: Job): string | null {
  const elapsedSeconds = jobElapsedSeconds(job);
  if (elapsedSeconds === null) {
    return null;
  }

  return `Took ${formatElapsed(elapsedSeconds)}`;
}

export function jobTimeLabel(
  job: Job,
  nowMs = Date.now(),
  tracker?: JobTimingTracker | null,
): string | null {
  if (isActiveJobStatus(job.status)) {
    return jobRemainingTimeLabel(job, nowMs, tracker);
  }

  return jobElapsedTimeLabel(job);
}
