import { useQuery, queryOptions } from "@tanstack/react-query";
import { fetchExternalJobs } from "@/entities/operation/api/externalJobs";
import { jobKeys, jobsPollDelay } from "@/entities/operation/jobQueries";
import { newerExternalJobs } from "@/entities/operation/jobsCache";
import { mergedRead } from "@/shared/query/queryClient";
import type { ExternalJobsResponse } from "@/shared/types";

export const NO_EXTERNAL_JOBS: ExternalJobsResponse = {
  jobs: [],
  trainers: [],
  active_count: 0,
  revision: 0,
};

const readExternalJobs = mergedRead(
  // A trainer that is not running is an expected state, not an error to retry.
  (signal) => fetchExternalJobs(signal).catch(() => NO_EXTERNAL_JOBS),
  newerExternalJobs,
);

/** The external trainers' jobs and which trainers answer: polled by the jobs drawer, re-read by
 * a dialog. */
export function externalJobsQueryOptions() {
  return queryOptions({
    queryKey: jobKeys.external,
    queryFn: readExternalJobs,
    meta: { pushFed: true },
  });
}

/** Mounted once by `ActivitySync` so external training polling runs in one place. */
export function useExternalJobsQuery(streamConnected: boolean) {
  return useQuery({
    ...externalJobsQueryOptions(),
    refetchInterval: (query) =>
      jobsPollDelay(streamConnected, (query.state.data?.active_count ?? 0) > 0),
    refetchIntervalInBackground: true,
  });
}

/** Subscribes to cached external training runs without starting extra polling timers. */
export function useExternalJobs(): ExternalJobsResponse {
  const query = useQuery({
    ...externalJobsQueryOptions(),
    staleTime: Infinity,
  });
  return query.data ?? NO_EXTERNAL_JOBS;
}
