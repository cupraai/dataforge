import { requestJson } from "@/shared/api/http";
import type {
  ExternalJob,
  ExternalJobStopResponse,
  ExternalJobsResponse,
  ExternalTrainer,
  TrainingLossResponse,
  TrainingSamplesResponse,
} from "@/shared/types";

export async function fetchExternalJobs(signal?: AbortSignal): Promise<ExternalJobsResponse> {
  return requestJson<ExternalJobsResponse>("/api/external/jobs", { signal });
}

export async function fetchTrainingSamples(
  trainer: ExternalTrainer,
  trainingName: string,
  signal?: AbortSignal,
): Promise<TrainingSamplesResponse> {
  return requestJson<TrainingSamplesResponse>(
    `/api/external/${trainer}/training/${encodeURIComponent(trainingName)}/samples`,
    { signal },
  );
}

export async function fetchTrainingLoss(
  trainer: ExternalTrainer,
  trainingName: string,
  signal?: AbortSignal,
): Promise<TrainingLossResponse> {
  return requestJson<TrainingLossResponse>(
    `/api/external/${trainer}/training/${encodeURIComponent(trainingName)}/loss`,
    { signal },
  );
}

export async function stopExternalJob(
  job: Pick<ExternalJob, "provider" | "id">,
): Promise<ExternalJobStopResponse> {
  return requestJson<ExternalJobStopResponse>(
    `/api/external/${job.provider}/jobs/${encodeURIComponent(job.id)}/stop`,
    { method: "POST" },
  );
}
