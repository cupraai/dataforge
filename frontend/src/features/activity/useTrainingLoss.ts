import { useQuery } from "@tanstack/react-query";
import { fetchTrainingLoss } from "@/entities/operation/api/externalJobs";
import { externalJobShowsSamples } from "@/entities/operation/externalJobs";
import { jobKeys } from "@/entities/operation/jobQueries";
import type { ExternalJob, TrainingLossPoint } from "@/shared/types";

/** A graph of a few hundred points barely moves between polls. */
const POLL_MS = 10000;
const NO_POINTS: TrainingLossPoint[] = [];

/** The loss by step of a run DataForge watches in an external trainer, polled while it runs. */
export function useExternalTrainingLoss(job: ExternalJob | null): TrainingLossPoint[] {
  const run = job && externalJobShowsSamples(job) ? job : null;
  const { data } = useQuery({
    queryKey: jobKeys.loss(run?.provider ?? "ai_toolkit", run?.name ?? ""),
    queryFn: async ({ client, queryKey, signal }) => {
      const { points, available } = await fetchTrainingLoss(run!.provider, run!.name, signal);
      // A trainer that misses one poll, say slow to read a long run's log, keeps the graph drawn.
      return available ? points : (client.getQueryData<TrainingLossPoint[]>(queryKey) ?? NO_POINTS);
    },
    enabled: run !== null,
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: true,
    // A trainer that is not running just means no graph yet.
    retry: false,
  });

  return (run && data) || NO_POINTS;
}
