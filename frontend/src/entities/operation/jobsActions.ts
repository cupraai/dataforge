import { useCallback, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { stopExternalJob as stopExternalJobRequest } from "@/entities/operation/api/externalJobs";
import {
  cancelJob as cancelJobRequest,
  deleteJob as deleteJobRequest,
  resumeWorkflow as resumeWorkflowRequest,
} from "@/entities/operation/api/jobs";
import { startOperation, type OperationStartSettings } from "@/entities/operation/api/operations";
import { runWorkflow as runWorkflowRequest } from "@/entities/operation/api/workflows";
import { externalJobKey } from "@/entities/operation/externalJobs";
import { NO_EXTERNAL_JOBS } from "@/entities/operation/externalJobsQuery";
import { useJobPendingStore } from "@/entities/operation/jobPendingStore";
import { jobKeys, removeOptimistically } from "@/entities/operation/jobQueries";
import { EMPTY_LIVE_JOBS, upsertByRevision, type LiveJobs } from "@/entities/operation/jobsCache";
import { formatApiError } from "@/shared/api/http";
import { useNotify } from "@/shared/notifications/notifications";
import type { ExternalJob, ExternalJobsResponse, Job, OperationId } from "@/shared/types";

export interface JobsActions {
  startJob: (
    jobType: OperationId,
    folderPath: string,
    body?: OperationStartSettings,
    paths?: string[],
  ) => Promise<Job | null>;
  /** Queues a saved workflow's steps on `paths`, or the whole folder; null once reported. */
  runWorkflow: (folderPath: string, name: string, paths?: string[]) => Promise<Job[] | null>;
  /** Re-queues a stopped workflow step and the steps it stopped, which the server replaces. */
  resumeWorkflow: (jobId: string, skippedIds: readonly string[]) => Promise<Job[] | null>;
  cancelJob: (jobId: string) => Promise<Job | null>;
  stopExternalJob: (job: ExternalJob) => Promise<boolean>;
  deleteJob: (jobId: string) => Promise<boolean>;
  /** Reads the latest committed jobs list without subscribing the caller to SSE ticks. */
  getJobs: () => Job[];
  /** Reads the latest committed external jobs list without subscribing the caller to SSE ticks. */
  getExternalJobs: () => ExternalJob[];
}

/** Stable job mutations and cache-backed readers that never re-render callers on SSE ticks. */
export function useJobsActions(): JobsActions {
  const queryClient = useQueryClient();
  const notify = useNotify();

  const reportError = useCallback(
    (prefix: string, error: unknown) =>
      notify({ variant: "danger", message: `${prefix}${formatApiError(error)}` }),
    [notify],
  );

  const refreshLive = useCallback(
    () => queryClient.invalidateQueries({ queryKey: jobKeys.live }),
    [queryClient],
  );

  const startJob = useCallback(
    async (
      jobType: OperationId,
      folderPath: string,
      body?: OperationStartSettings,
      paths?: string[],
    ): Promise<Job | null> => {
      const pending = useJobPendingStore.getState();
      pending.setStartingJob({ folder: folderPath, jobType });
      try {
        const created = await startOperation(jobType, folderPath, body ?? {}, paths);
        queryClient.setQueryData<LiveJobs>(jobKeys.live, (live) => upsertByRevision(live, created));
        await refreshLive();
        return created;
      } catch (error) {
        reportError("", error);
        return null;
      } finally {
        useJobPendingStore.getState().setStartingJob(null);
      }
    },
    [queryClient, refreshLive, reportError],
  );

  const runWorkflow = useCallback(
    async (folderPath: string, name: string, paths?: string[]): Promise<Job[] | null> => {
      useJobPendingStore.getState().setStartingWorkflow({ folder: folderPath, name });
      try {
        const response = await runWorkflowRequest(folderPath, name, paths);
        queryClient.setQueryData<LiveJobs>(jobKeys.live, (live) =>
          response.jobs.reduce((merged, job) => upsertByRevision(merged, job), live),
        );
        await refreshLive();
        return response.jobs;
      } catch (error) {
        reportError("", error);
        return null;
      } finally {
        useJobPendingStore.getState().setStartingWorkflow(null);
      }
    },
    [queryClient, refreshLive, reportError],
  );

  const resumeWorkflow = useCallback(
    async (jobId: string, skippedIds: readonly string[]): Promise<Job[] | null> => {
      useJobPendingStore.getState().setResumingJobId(jobId);
      try {
        const response = await resumeWorkflowRequest(jobId);
        // The server deleted the never-started steps it queued again.
        await removeOptimistically(queryClient, skippedIds);
        queryClient.setQueryData<LiveJobs>(jobKeys.live, (live) =>
          response.jobs.reduce((merged, job) => upsertByRevision(merged, job), live),
        );
        await refreshLive();
        return response.jobs;
      } catch (error) {
        reportError("Could not resume the workflow: ", error);
        return null;
      } finally {
        useJobPendingStore.getState().setResumingJobId(null);
      }
    },
    [queryClient, refreshLive, reportError],
  );

  const cancelJob = useCallback(
    async (jobId: string): Promise<Job | null> => {
      useJobPendingStore.getState().setCancelState(jobId, true);
      try {
        const updated = await cancelJobRequest(jobId);
        useJobPendingStore.getState().setCancelState(jobId, false);
        await refreshLive();
        return updated;
      } catch (error) {
        useJobPendingStore.getState().setCancelState(null, false);
        reportError("", error);
        return null;
      }
    },
    [refreshLive, reportError],
  );

  const stopExternalJob = useCallback(
    async (job: ExternalJob): Promise<boolean> => {
      useJobPendingStore.getState().setStoppingExternalJobKey(externalJobKey(job));
      try {
        await stopExternalJobRequest(job);
        await queryClient.invalidateQueries({ queryKey: jobKeys.external });
        return true;
      } catch (error) {
        reportError("", error);
        return false;
      } finally {
        useJobPendingStore.getState().setStoppingExternalJobKey(null);
      }
    },
    [queryClient, reportError],
  );

  const deleteJob = useCallback(
    async (jobId: string): Promise<boolean> => {
      const context = await removeOptimistically(queryClient, [jobId]);
      try {
        await deleteJobRequest(jobId);
        return true;
      } catch (error) {
        queryClient.setQueryData(jobKeys.live, context.previous);
        reportError("Could not delete job: ", error);
        return false;
      } finally {
        await refreshLive();
      }
    },
    [queryClient, refreshLive, reportError],
  );

  const getJobs = useCallback(
    () => (queryClient.getQueryData<LiveJobs>(jobKeys.live) ?? EMPTY_LIVE_JOBS).jobs,
    [queryClient],
  );

  const getExternalJobs = useCallback(
    () =>
      (queryClient.getQueryData<ExternalJobsResponse>(jobKeys.external) ?? NO_EXTERNAL_JOBS).jobs,
    [queryClient],
  );

  return useMemo(
    () => ({
      startJob,
      runWorkflow,
      resumeWorkflow,
      cancelJob,
      stopExternalJob,
      deleteJob,
      getJobs,
      getExternalJobs,
    }),
    [
      cancelJob,
      deleteJob,
      getExternalJobs,
      getJobs,
      resumeWorkflow,
      runWorkflow,
      startJob,
      stopExternalJob,
    ],
  );
}
