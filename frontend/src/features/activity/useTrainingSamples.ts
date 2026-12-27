import { useQuery } from "@tanstack/react-query";
import { fetchTrainingSamples } from "@/entities/operation/api/externalJobs";
import { externalJobShowsSamples } from "@/entities/operation/externalJobs";
import { jobKeys } from "@/entities/operation/jobQueries";
import { NO_SAMPLE_ROUND, type TrainingSampleRound } from "@/entities/operation/trainingSamples";
import type { ExternalJob, ExternalTrainer } from "@/shared/types";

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

/** The latest samples of a run DataForge watches in an external trainer. */
export function useExternalTrainingSamples(job: ExternalJob | null): TrainingSampleRound {
  return useLatestSampleRound(
    job && externalJobShowsSamples(job) ? { trainer: job.provider, name: job.name } : null,
  );
}
