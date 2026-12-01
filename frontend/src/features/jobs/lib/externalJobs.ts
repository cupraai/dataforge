import type {
  ExternalJob,
  ExternalJobStatus,
  ExternalJobsResponse,
  ExternalTrainer,
} from "@/shared/types";
import { trainingRemainingTimeLabel } from "./jobs";

export const EXTERNAL_TRAINER_LABELS: Record<ExternalTrainer, string> = {
  ai_toolkit: "AI-Toolkit",
  fizgig: "Fizgig",
};

const STATUS_LABELS: Record<ExternalJobStatus, string> = {
  queued: "Queued",
  running: "Running",
  paused: "Paused",
  saving: "Saving checkpoint",
  stopping: "Stopping",
};

/** Names one run across trainers: ids are only unique within their trainer. */
export function externalJobKey(job: Pick<ExternalJob, "provider" | "id">): string {
  return `${job.provider}:${job.id}`;
}

export function externalTrainerAvailable(
  response: ExternalJobsResponse,
  trainer: ExternalTrainer,
): boolean {
  return response.trainers.some((state) => state.provider === trainer && state.available);
}

/** Jobs per trainer, in the order the server lists the trainers. */
export function groupByTrainer(
  jobs: readonly ExternalJob[],
): Array<[ExternalTrainer, ExternalJob[]]> {
  const groups = new Map<ExternalTrainer, ExternalJob[]>();
  for (const job of jobs) {
    const group = groups.get(job.provider);
    if (group) group.push(job);
    else groups.set(job.provider, [job]);
  }
  return [...groups];
}

export function externalJobProgressPercent(job: ExternalJob): number {
  if (!job.total_steps || job.total_steps <= 0) return 0;
  return Math.min(100, (job.step / job.total_steps) * 100);
}

export function externalJobRemainingTimeLabel(job: ExternalJob): string | null {
  if (job.status !== "running") return null;

  return trainingRemainingTimeLabel(job.step, job.total_steps, job.seconds_per_step);
}

/** A queued run has rendered nothing yet. */
export function externalJobShowsSamples(job: ExternalJob): boolean {
  return job.status !== "queued";
}

/** `stopping`: a stop asked for in this tab, which shows before the trainer reports it. */
export function externalJobStatusLabel(job: ExternalJob, stopping = false): string {
  if (stopping && job.status !== "saving" && job.status !== "stopping") {
    return job.stop_saves_checkpoint ? STATUS_LABELS.saving : STATUS_LABELS.stopping;
  }
  return STATUS_LABELS[job.status];
}
