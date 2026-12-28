import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { jobKeys } from "@/entities/operation/jobQueries";
import {
  newerExternalJobs,
  removeJobs,
  upsertByRevision,
  type LiveJobs,
} from "@/entities/operation/jobsCache";
import { useServerEvent } from "@/shared/events/serverEvents";
import type { ExternalJobsResponse, ServerEvent } from "@/shared/types";

/**
 * Applies one queued/external job SSE event into TanStack Query cache ordered by revision.
 * Isolated here so switching `job` to unified `run_progress` in T3.9 is a single-file change.
 */
export function applyJobServerEvent(queryClient: QueryClient, event: ServerEvent): boolean {
  if (event.type === "job") {
    queryClient.setQueryData<LiveJobs>(jobKeys.live, (live) => upsertByRevision(live, event.job));
    return true;
  }

  if (event.type === "jobs_removed") {
    queryClient.setQueryData<LiveJobs>(jobKeys.live, (live) =>
      removeJobs(live, event.ids, event.revision),
    );
    return true;
  }

  if (event.type === "external_jobs") {
    queryClient.setQueryData<ExternalJobsResponse>(jobKeys.external, (cached) =>
      newerExternalJobs(cached, event),
    );
    return true;
  }

  return false;
}

export function useJobServerEvents(): void {
  const queryClient = useQueryClient();
  useServerEvent((event) => {
    applyJobServerEvent(queryClient, event);
  });
}
