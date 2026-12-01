import { useQuery } from "@tanstack/react-query";
import { fetchTrainingLoss } from "@/features/jobs/api/externalJobs";
import { externalJobShowsSamples } from "@/features/jobs/lib/externalJobs";
import { jobKeys } from "@/features/jobs/lib/jobQueries";
import type { ExternalJob, TrainingLossPoint } from "@/shared/types";

/** A graph of a few hundred points barely moves between polls. */
const POLL_MS = 10000;
const NO_POINTS: TrainingLossPoint[] = [];

/** The loss by step of a run DataForge watches in an external trainer, polled while it runs. */
export function useExternalTrainingLoss(job: ExternalJob | null): TrainingLossPoint[] {
  const run = job && externalJobShowsSamples(job) ? job : null;
  const { data } = useQuery({
    queryKey: jobKeys.loss(run?.provider ?? "ai_toolkit", run?.name ?? ""),
    queryFn: async ({ signal }) => {
      const { points } = await fetchTrainingLoss(run!.provider, run!.name, signal);
      return points;
    },
    enabled: run !== null,
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: true,
    // A trainer that is not running just means no graph yet.
    retry: false,
  });

  return (run && data) || NO_POINTS;
}
