import type { QueryClient } from "@tanstack/react-query";
import { jobKeys } from "@/entities/operation/jobQueries";
import {
  newerExternalJobs,
  removeJobs,
  upsertByRevision,
  type LiveJobs,
} from "@/entities/operation/jobsCache";
import type { ExternalJobsResponse, ServerEvent } from "@/shared/types";

/**
 * Applies one queued/external job SSE event into TanStack Query cache ordered by revision.
 */
export function applyJobServerEvent(queryClient: QueryClient, event: ServerEvent): boolean {
  if (event.type === "run_progress") {
    if (event.kind !== "job" || !event.job) return false;
    const job = event.job;
    queryClient.setQueryData<LiveJobs>(jobKeys.live, (live) => upsertByRevision(live, job));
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
