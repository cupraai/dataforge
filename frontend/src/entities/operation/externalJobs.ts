import type {
  ExternalJob,
  ExternalJobStatus,
  ExternalTrainer,
  ExternalTrainerState,
} from "@/shared/types";
import { trainingRemainingTimeLabel } from "./jobs";

export const EXTERNAL_TRAINER_LABELS: Record<ExternalTrainer, string> = {
  ai_toolkit: "AI-Toolkit",
  fizgig: "Fizgig",
};

export type ExternalTrainerConnectivity =
  | "unknown"
  | "all-reachable"
  | "partial"
  | "all-unreachable";

export interface ExternalTrainerSummary {
  connectivity: ExternalTrainerConnectivity;
  reachable: ExternalTrainer[];
  unreachable: ExternalTrainer[];
}

export function summarizeExternalTrainers(
  trainers: readonly ExternalTrainerState[],
): ExternalTrainerSummary {
  const reachable: ExternalTrainer[] = [];
  const unreachable: ExternalTrainer[] = [];
  for (const trainer of trainers) {
    if (trainer.available) reachable.push(trainer.provider);
    else unreachable.push(trainer.provider);
  }
  const connectivity: ExternalTrainerConnectivity =
    trainers.length === 0
      ? "unknown"
      : unreachable.length === 0
        ? "all-reachable"
        : reachable.length === 0
          ? "all-unreachable"
          : "partial";
  return { connectivity, reachable, unreachable };
}

export function formatExternalTrainerNames(providers: readonly ExternalTrainer[]): string {
  const names = providers.map((provider) => EXTERNAL_TRAINER_LABELS[provider]);
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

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
