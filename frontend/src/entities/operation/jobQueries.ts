import { useCallback, useEffect, useMemo, useRef } from "react";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { fetchJobs, fetchLatestFolderJob } from "@/entities/operation/api/jobs";
import { useActivitySeenAtMs } from "@/entities/operation/activityPanelStore";
import {
  isActiveJobStatus,
  isTerminalJobStatus,
  jobShowsErrorState,
  jobShowsWarningState,
  queuedFolderJobs,
  selectFolderJob,
} from "@/entities/operation/jobs";
import {
  EMPTY_LIVE_JOBS,
  mergeJobsListing,
  PENDING_REMOVAL_REVISION,
  removeJobs,
  type LiveJobs,
} from "@/entities/operation/jobsCache";
import { isUnseenJob } from "@/entities/operation/jobSeen";
import type { JobsQuery } from "@/entities/operation/jobFilters";
import { folderKey, foldersMatch } from "@/shared/lib/folderPath";
import { mergedRead } from "@/shared/query/queryClient";
import type { ExternalTrainer, Job } from "@/shared/types";

// Fast poll only when the push stream is down.
export const DISCONNECTED_ACTIVE_POLL_MS = 1000;
export const DISCONNECTED_IDLE_POLL_MS = 8000;
// Slow reconciliation while connected: a full stream queue can still drop frames.
export const CONNECTED_ACTIVE_POLL_MS = 15000;
export const CONNECTED_IDLE_POLL_MS = 60000;
// Hidden tabs drop the stream on purpose; do not treat that as disconnected (fast poll).
export const HIDDEN_POLL_MS = 60000;

export function jobsPollDelay(streamConnected: boolean, hasActiveJobs: boolean): number {
  if (document.visibilityState !== "visible") return HIDDEN_POLL_MS;
  if (streamConnected) return hasActiveJobs ? CONNECTED_ACTIVE_POLL_MS : CONNECTED_IDLE_POLL_MS;
  return hasActiveJobs ? DISCONNECTED_ACTIVE_POLL_MS : DISCONNECTED_IDLE_POLL_MS;
}

export const readLiveJobs = mergedRead((signal) => fetchJobs({ signal }), mergeJobsListing);

export const jobKeys = {
  live: ["jobs", "live"] as const,
  external: ["jobs", "external"] as const,
  history: ["jobs", "history"] as const,
  /** Every stored job, unfiltered: what Settings' Delete all jobs counts in its confirmation. */
  total: ["jobs", "total"] as const,
  historyPage: (query: JobsQuery) => ["jobs", "history", query] as const,
  folderLatest: (folderPath: string) => ["jobs", "folder-latest", folderKey(folderPath)] as const,
  results: (jobId: string, finishedAt: string | null | undefined) =>
    ["jobs", "results", jobId, finishedAt ?? null] as const,
  samples: (trainer: ExternalTrainer, trainingName: string) =>
    ["jobs", "samples", trainer, trainingName] as const,
  loss: (trainer: ExternalTrainer, trainingName: string) =>
    ["jobs", "loss", trainer, trainingName] as const,
};

/** Drops jobs from the live list before the server confirms; the snapshot undoes it. */
export async function removeOptimistically(queryClient: QueryClient, ids: readonly string[]) {
  await queryClient.cancelQueries({ queryKey: jobKeys.live });
  const previous = queryClient.getQueryData<LiveJobs>(jobKeys.live);
  queryClient.setQueryData<LiveJobs>(jobKeys.live, (live) =>
    removeJobs(live, ids, PENDING_REMOVAL_REVISION),
  );
  return { previous };
}

/** Mounted once by `ActivitySync` so polling runs regardless of whether the panel is open. */
export function useLiveJobsQuery(streamConnected: boolean) {
  return useQuery({
    queryKey: jobKeys.live,
    queryFn: readLiveJobs,
    refetchInterval: (query) =>
      jobsPollDelay(
        streamConnected,
        (query.state.data?.jobs ?? []).some((job) => isActiveJobStatus(job.status)),
      ),
    refetchIntervalInBackground: true,
    meta: { pushFed: true },
  });
}

/** Subscribes to cached live jobs without starting extra polling timers. */
export function useLiveJobs(): { jobs: Job[]; jobsLoaded: boolean } {
  const query = useQuery({
    queryKey: jobKeys.live,
    queryFn: readLiveJobs,
    staleTime: Infinity,
    meta: { pushFed: true },
  });
  return {
    jobs: (query.data ?? EMPTY_LIVE_JOBS).jobs,
    jobsLoaded: query.data !== undefined,
  };
}

/**
 * True while a queued job is actively running on `folderPath`.
 * Selects a primitive boolean so SSE progress ticks never re-render the caller.
 */
export function useHasRunningFolderJob(folderPath: string | undefined): boolean {
  const select = useCallback(
    (live: LiveJobs) =>
      Boolean(
        folderPath &&
        live.jobs.some((job) => job.status === "running" && foldersMatch(job.folder, folderPath)),
      ),
    [folderPath],
  );
  const { data } = useQuery({
    queryKey: jobKeys.live,
    queryFn: readLiveJobs,
    staleTime: Infinity,
    meta: { pushFed: true },
    select,
    notifyOnChangeProps: ["data"],
  });
  return data ?? false;
}

export function useUnseenJobs(jobs: readonly Job[]) {
  const seenAtMs = useActivitySeenAtMs();
  return useMemo(() => {
    if (seenAtMs === null) {
      return {
        seenAtMs: 0,
        unseenCount: 0,
        unseenFailed: false,
        unseenWarning: false,
      };
    }
    const unseen = jobs.filter((job) => isUnseenJob(job, seenAtMs));
    return {
      seenAtMs,
      unseenCount: unseen.length,
      unseenFailed: unseen.some(jobShowsErrorState),
      unseenWarning: unseen.some(jobShowsWarningState),
    };
  }, [jobs, seenAtMs]);
}

export function useFolderJob(folderPath: string | undefined) {
  const { jobs } = useLiveJobs();

  const contextJob = useMemo(() => selectFolderJob(jobs, folderPath), [jobs, folderPath]);

  // The live list holds recent jobs only; an older folder's last run is asked for directly.
  const latestQuery = useQuery({
    queryKey: jobKeys.folderLatest(folderPath ?? ""),
    queryFn: ({ signal }) => fetchLatestFolderJob(folderPath!, signal),
    enabled: Boolean(folderPath) && !contextJob,
  });

  const resolvedJob = contextJob ?? (folderPath ? (latestQuery.data ?? null) : null);

  const queuedJobs = useMemo(
    () =>
      queuedFolderJobs(jobs, folderPath).filter((job) => !resolvedJob || job.id !== resolvedJob.id),
    [jobs, folderPath, resolvedJob],
  );

  return {
    job: resolvedJob,
    queuedJobs,
  };
}

export function useJobTransitions(onTerminalForFolder: (folderPath: string) => void) {
  const { jobs, jobsLoaded } = useLiveJobs();
  const previousStatusesRef = useRef<Map<string, Job["status"]>>(new Map());
  const seededRef = useRef(false);

  useEffect(() => {
    if (!jobsLoaded) return;
    for (const job of jobs) {
      const previousStatus = previousStatusesRef.current.get(job.id);
      const becameTerminal = previousStatus
        ? !isTerminalJobStatus(previousStatus) && isTerminalJobStatus(job.status)
        : seededRef.current && isTerminalJobStatus(job.status);

      if (becameTerminal) {
        onTerminalForFolder(job.folder);
      }

      previousStatusesRef.current.set(job.id, job.status);
    }
    seededRef.current = true;
  }, [jobs, jobsLoaded, onTerminalForFolder]);
}
