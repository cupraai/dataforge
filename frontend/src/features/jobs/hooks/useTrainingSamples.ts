import { useQuery } from "@tanstack/react-query";
import { fetchTrainingSamples } from "@/features/jobs/api/externalJobs";
import { fetchJobResults } from "@/features/jobs/api/jobs";
import { externalJobShowsSamples } from "@/features/jobs/lib/externalJobs";
import { jobKeys } from "@/features/jobs/lib/jobQueries";
import { isActiveJobStatus } from "@/features/jobs/lib/jobs";
import { NO_SAMPLE_ROUND, type TrainingSampleRound } from "@/features/jobs/lib/trainingSamples";
import type { ExternalJob, ExternalTrainer, Job } from "@/shared/types";

/** Samples only appear every few hundred steps, so a slow poll is plenty. */
const POLL_MS = 10000;

interface SampledRun {
  trainer: ExternalTrainer;
  name: string;
}

/** The latest samples of a run in progress, polled; a null run fetches nothing. */
function useLatestSampleRound(run: SampledRun | null): TrainingSampleRound {
  const { data } = useQuery({
    queryKey: jobKeys.samples(run?.trainer ?? "ai_toolkit", run?.name ?? ""),
    queryFn: async ({ signal }): Promise<TrainingSampleRound> => {
      const { samples, unit, position } = await fetchTrainingSamples(
        run!.trainer,
        run!.name,
        signal,
      );
      return { samples, unit, position: position ?? null };
    },
    enabled: run !== null,
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: true,
    // A trainer that is not running just means no samples to show yet.
    retry: false,
  });

  return (run && data) || NO_SAMPLE_ROUND;
}

function useFinishedRunSamples(job: Job | null, enabled: boolean): TrainingSampleRound {
  const jobId = job?.id ?? "";
  // The step the samples were taken at; older runs only recorded where they stopped.
  const position = job?.stats?.sample_step ?? job?.processed ?? 0;

  const { data } = useQuery({
    queryKey: jobKeys.finishedSamples(jobId, position),
    queryFn: async ({ signal }): Promise<TrainingSampleRound> => {
      const results = await fetchJobResults(jobId, signal);
      const samples = results
        .filter((result) => result.status === "sample")
        .map((result) => ({
          path: result.path,
          name: result.name,
          prompt: result.description ?? "",
        }));
      return { samples, unit: "step", position };
    },
    enabled: enabled && Boolean(jobId),
    // A job whose history has been pruned simply has no samples left to show.
    retry: false,
  });

  return (enabled && data) || NO_SAMPLE_ROUND;
}

/** The sample images from a Train LoRA job's most recent sampled step. */
export function useTrainingSamples(job: Job | null): TrainingSampleRound {
  const trainingName = job?.job_type === "train_lora" ? (job.external_ref ?? null) : null;
  const active = job ? isActiveJobStatus(job.status) : false;

  const polled = useLatestSampleRound(
    active && trainingName ? { trainer: "ai_toolkit", name: trainingName } : null,
  );
  const finished = useFinishedRunSamples(job, Boolean(trainingName) && !active);

  if (!trainingName) return NO_SAMPLE_ROUND;
  return active ? polled : finished;
}

/** The same samples for a run DataForge only watches in an external trainer. */
export function useExternalTrainingSamples(job: ExternalJob | null): TrainingSampleRound {
  return useLatestSampleRound(
    job && externalJobShowsSamples(job) ? { trainer: job.provider, name: job.name } : null,
  );
}
