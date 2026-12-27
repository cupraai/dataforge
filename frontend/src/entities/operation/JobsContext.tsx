import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { startAutomationJob } from "@/entities/operation/api/startJob";
import { startOperation, usesGenericOperationStart } from "@/entities/operation/api/operations";
import type { JobStartBody } from "@/entities/operation/api/jobStartBodies";
import { runWorkflow as runWorkflowRequest } from "@/entities/operation/api/workflows";
import {
  cancelJob,
  deleteJob,
  fetchJobs,
  fetchLatestFolderJob,
  resumeWorkflow as resumeWorkflowRequest,
} from "@/entities/operation/api/jobs";
import { stopExternalJob as stopExternalJobRequest } from "@/entities/operation/api/externalJobs";
import { useServerEvent, useStreamConnected } from "@/shared/events/serverEvents";
import { formatApiError } from "@/shared/api/http";
import {
  FOLDER_INSTRUCTIONS_KEY,
  INSTRUCTION_READING_JOB_TYPES,
} from "@/entities/caption/useFolderInstructions";
import { useNotify } from "@/shared/notifications/notifications";
import { mergedRead } from "@/shared/query/queryClient";
import type {
  ExternalJob,
  ExternalJobsResponse,
  Job,
  JobType,
  OperationSettings,
  VideoProjectExportState,
} from "@/shared/types";
import { useVideoExports } from "@/entities/project/useVideoExports";
import {
  isActiveJobStatus,
  isTerminalJobStatus,
  jobShowsErrorState,
  jobShowsWarningState,
  queuedFolderJobs,
  runningJobCount,
  selectFolderJob,
} from "@/entities/operation/jobs";
import {
  isUnseenJob,
  JOBS_SEEN_AT_KEY,
  nextJobsSeenAt,
  parseJobsSeenAt,
  readJobsSeenAt,
  writeJobsSeenAt,
} from "@/entities/operation/jobSeen";
import { jobKeys, removeOptimistically } from "@/entities/operation/jobQueries";
import { externalJobsQueryOptions, NO_EXTERNAL_JOBS } from "@/entities/operation/externalJobsQuery";
import { externalJobKey } from "@/entities/operation/externalJobs";
import {
  EMPTY_LIVE_JOBS,
  mergeJobsListing,
  newerExternalJobs,
  removeJobs,
  upsertByRevision,
  type LiveJobs,
} from "@/entities/operation/jobsCache";
import { JobsActionsContext, type ActivityTab, type JobsActionsContextValue } from "./jobsActions";
import {
  useActivityOpen,
  useActivityPanelStore,
  useActivityTab,
  useFocusedJobId,
} from "./activityPanelStore";

export type { ActivityTab };

type StartingJob = {
  folder: string;
  jobType: JobType;
};

// Fast poll only when the push stream is down.
export const DISCONNECTED_ACTIVE_POLL_MS = 1000;
export const DISCONNECTED_IDLE_POLL_MS = 8000;
// Slow reconciliation while connected: a full stream queue can still drop frames.
export const CONNECTED_ACTIVE_POLL_MS = 15000;
export const CONNECTED_IDLE_POLL_MS = 60000;
// Hidden tabs drop the stream on purpose; do not treat that as disconnected (fast poll).
export const HIDDEN_POLL_MS = 60000;

function jobsPollDelay(streamConnected: boolean, hasActiveJobs: boolean): number {
  if (document.visibilityState !== "visible") return HIDDEN_POLL_MS;
  if (streamConnected) return hasActiveJobs ? CONNECTED_ACTIVE_POLL_MS : CONNECTED_IDLE_POLL_MS;
  return hasActiveJobs ? DISCONNECTED_ACTIVE_POLL_MS : DISCONNECTED_IDLE_POLL_MS;
}

const readLiveJobs = mergedRead((signal) => fetchJobs({ signal }), mergeJobsListing);

interface JobsContextValue {
  jobs: Job[];
  jobsLoaded: boolean;
  externalJobs: ExternalJob[];
  /** Video exports still rendering; they run outside the job queue but show beside its jobs. */
  videoExports: VideoProjectExportState[];
  activeCount: number;
  /** Jobs that finished after the drawer was last closed; the drawer marks them "New". */
  seenAtMs: number;
  unseenCount: number;
  /** Any unseen job failed or was interrupted. */
  unseenFailed: boolean;
  /** Any unseen job finished with warnings. */
  unseenWarning: boolean;
  drawerOpen: boolean;
  activityTab: ActivityTab;
  setActivityTab: (tab: ActivityTab) => void;
  startingJob: StartingJob | null;
  cancellingJobId: string | null;
  /** `externalJobKey` of the external job whose stop is in flight. */
  stoppingExternalJobKey: string | null;
  openDrawer: () => void;
  openActivity: (tab?: ActivityTab) => void;
  closeDrawer: () => void;
  toggleDrawer: () => void;
  /** Opens the drawer on one job's card, as a notification's Show job does. */
  showJob: (jobId: string) => void;
  /** The job `showJob` asked for, until the drawer has brought its card into view. */
  focusedJobId: string | null;
  clearFocusedJob: () => void;
  /** The drawer's filter, or null when it shows every job; closing marks only shown jobs seen. */
  setShownJobFilter: (isShown: ((job: Job) => boolean) | null) => void;
  startJob: (
    jobType: JobType,
    folderPath: string,
    body?: JobStartBody,
    paths?: string[],
  ) => Promise<Job | null>;
  /** Queues a saved workflow's steps on `paths`, or the whole folder; null once reported. */
  runWorkflow: (folderPath: string, name: string, paths?: string[]) => Promise<Job[] | null>;
  /** The workflow whose run request is in flight. */
  startingWorkflow: { folder: string; name: string } | null;
  /** Re-queues a stopped workflow step and the steps it stopped, which the server replaces. */
  resumeWorkflow: (jobId: string, skippedIds: readonly string[]) => Promise<Job[] | null>;
  /** The stopped step whose resume request is in flight. */
  resumingJobId: string | null;
  cancelJob: (jobId: string) => Promise<Job | null>;
  stopExternalJob: (job: ExternalJob) => Promise<boolean>;
  cancelVideoExport: (exportId: string) => void;
  deleteJob: (jobId: string) => Promise<boolean>;
}

const JobsContext = createContext<JobsContextValue | null>(null);

interface RunWorkflowVariables {
  folderPath: string;
  name: string;
  paths?: string[];
}

interface StartJobVariables {
  jobType: JobType;
  folderPath: string;
  body?: JobStartBody;
  paths?: string[];
}

/** The mutation's result, or `fallback` once its `onError` has told the user. */
async function settle<T>(run: Promise<T>, fallback: T): Promise<T> {
  try {
    return await run;
  } catch {
    return fallback;
  }
}

function useJobPushes(queryClient: QueryClient) {
  useServerEvent((event) => {
    if (event.type === "job") {
      queryClient.setQueryData<LiveJobs>(jobKeys.live, (live) => upsertByRevision(live, event.job));
      return;
    }

    if (event.type === "jobs_removed") {
      queryClient.setQueryData<LiveJobs>(jobKeys.live, (live) =>
        removeJobs(live, event.ids, event.revision),
      );
      return;
    }

    if (event.type === "external_jobs") {
      queryClient.setQueryData<ExternalJobsResponse>(jobKeys.external, (cached) =>
        newerExternalJobs(cached, event),
      );
    }
  });
}

export function JobsProvider({ children }: { children: ReactNode }) {
  const notify = useNotify();
  const queryClient = useQueryClient();
  const streamConnected = useStreamConnected();
  const drawerOpen = useActivityOpen();
  const activityTab = useActivityTab();
  const focusedJobId = useFocusedJobId();
  const setActivityTab = useActivityPanelStore((state) => state.setTab);
  const openActivity = useActivityPanelStore((state) => state.openActivity);
  const openDrawer = useActivityPanelStore((state) => state.openDrawer);
  const closeDrawer = useActivityPanelStore((state) => state.closeDrawer);
  const toggleDrawer = useActivityPanelStore((state) => state.toggleDrawer);
  const showJob = useActivityPanelStore((state) => state.showJob);
  const clearFocusedJob = useActivityPanelStore((state) => state.clearFocusedJob);
  const [seenAtMs, setSeenAtMs] = useState(() => readJobsSeenAt());

  const liveQuery = useQuery({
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

  const externalQuery = useQuery({
    ...externalJobsQueryOptions(),
    refetchInterval: (query) =>
      jobsPollDelay(streamConnected, (query.state.data?.active_count ?? 0) > 0),
    refetchIntervalInBackground: true,
  });

  useJobPushes(queryClient);

  const jobsLoaded = liveQuery.data !== undefined;
  const jobs = (liveQuery.data ?? EMPTY_LIVE_JOBS).jobs;
  const external = externalQuery.data ?? NO_EXTERNAL_JOBS;
  const { refetch: refetchLive } = liveQuery;
  const { refetch: refetchExternal } = externalQuery;

  useEffect(() => {
    if (!drawerOpen) return;
    void refetchLive();
    void refetchExternal();
  }, [drawerOpen, refetchLive, refetchExternal]);

  // Another tab closing its drawer has seen the same jobs.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== JOBS_SEEN_AT_KEY) return;
      const next = parseJobsSeenAt(event.newValue);
      if (next !== null) setSeenAtMs(next);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const jobsRef = useRef(jobs);
  const externalJobsRef = useRef(external.jobs);
  useLayoutEffect(() => {
    jobsRef.current = jobs;
    externalJobsRef.current = external.jobs;
  }, [jobs, external.jobs]);
  const getJobs = useCallback(() => jobsRef.current, []);
  const getExternalJobs = useCallback(() => externalJobsRef.current, []);

  const shownJobFilterRef = useRef<((job: Job) => boolean) | null>(null);
  const setShownJobFilter = useCallback((isShown: ((job: Job) => boolean) | null) => {
    shownJobFilterRef.current = isShown;
  }, []);

  // Seen on close or tab leave, not open: marking on open erases the markers the user came to read.
  const viewingJobs = drawerOpen && activityTab === "jobs";
  useEffect(() => {
    if (!viewingJobs) return;
    return () => {
      const isShown = shownJobFilterRef.current ?? undefined;
      const next = nextJobsSeenAt(jobsRef.current, Date.now(), isShown, readJobsSeenAt());
      writeJobsSeenAt(next);
      setSeenAtMs(next);
    };
  }, [viewingJobs]);

  const { unseenCount, unseenFailed, unseenWarning } = useMemo(() => {
    const unseen = jobs.filter((job) => isUnseenJob(job, seenAtMs));
    return {
      unseenCount: unseen.length,
      unseenFailed: unseen.some(jobShowsErrorState),
      unseenWarning: unseen.some(jobShowsWarningState),
    };
  }, [jobs, seenAtMs]);

  const { exports: allExports, cancel: cancelExport } = useVideoExports();
  const videoExports = useMemo(
    () => allExports.filter((item) => item.status === "running"),
    [allExports],
  );

  const activeCount = useMemo(
    () => runningJobCount(jobs, external.jobs) + videoExports.length,
    [jobs, external.jobs, videoExports.length],
  );

  // The backend reports which instruction files these jobs lock, so re-read when the set changes.
  const instructionJobIds = jobs
    .filter(
      (job) => INSTRUCTION_READING_JOB_TYPES.has(job.job_type) && isActiveJobStatus(job.status),
    )
    .map((job) => job.id)
    .join(" ");
  useEffect(() => {
    void queryClient.invalidateQueries({ queryKey: FOLDER_INSTRUCTIONS_KEY });
  }, [instructionJobIds, queryClient]);

  const refreshLive = useCallback(
    () => queryClient.invalidateQueries({ queryKey: jobKeys.live }),
    [queryClient],
  );

  const reportError = useCallback(
    (prefix: string, error: unknown) =>
      notify({ variant: "danger", message: `${prefix}${formatApiError(error)}` }),
    [notify],
  );

  const start = useMutation({
    mutationFn: ({ jobType, folderPath, body, paths }: StartJobVariables) =>
      usesGenericOperationStart(jobType)
        ? startOperation(
            jobType,
            folderPath,
            (body ?? {}) as OperationSettings[typeof jobType],
            paths,
          )
        : startAutomationJob(jobType, folderPath, body, paths),
    onSuccess: async (created) => {
      queryClient.setQueryData<LiveJobs>(jobKeys.live, (live) => upsertByRevision(live, created));
      await refreshLive();
    },
    onError: (error) => reportError("", error),
  });

  const run = useMutation({
    mutationFn: ({ folderPath, name, paths }: RunWorkflowVariables) =>
      runWorkflowRequest(folderPath, name, paths),
    onSuccess: async (response) => {
      queryClient.setQueryData<LiveJobs>(jobKeys.live, (live) =>
        response.jobs.reduce((merged, job) => upsertByRevision(merged, job), live),
      );
      await refreshLive();
    },
    onError: (error) => reportError("", error),
  });

  const resume = useMutation({
    mutationFn: ({ jobId }: { jobId: string; skippedIds: readonly string[] }) =>
      resumeWorkflowRequest(jobId),
    onSuccess: async (response, { skippedIds }) => {
      // The server deleted the never-started steps it queued again.
      await removeOptimistically(queryClient, skippedIds);
      queryClient.setQueryData<LiveJobs>(jobKeys.live, (live) =>
        response.jobs.reduce((merged, job) => upsertByRevision(merged, job), live),
      );
      await refreshLive();
    },
    onError: (error) => reportError("Could not resume the workflow: ", error),
  });

  const cancel = useMutation({
    mutationFn: cancelJob,
    onSuccess: refreshLive,
    onError: (error) => reportError("", error),
  });

  const stop = useMutation({
    mutationFn: stopExternalJobRequest,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: jobKeys.external }),
    onError: (error) => reportError("", error),
  });

  const remove = useMutation({
    mutationFn: deleteJob,
    onMutate: (jobId) => removeOptimistically(queryClient, [jobId]),
    onError: (error, _jobId, context) => {
      queryClient.setQueryData(jobKeys.live, context?.previous);
      reportError("Could not delete job: ", error);
    },
    onSettled: refreshLive,
  });

  const startingFolder = start.isPending ? start.variables?.folderPath : undefined;
  const startingType = start.isPending ? start.variables?.jobType : undefined;
  const startingJob = useMemo<StartingJob | null>(
    () =>
      startingFolder && startingType ? { folder: startingFolder, jobType: startingType } : null,
    [startingFolder, startingType],
  );

  // "Cancelling" lasts until the job leaves queued/running; slow jobs finish the file first.
  const cancelTarget = cancel.isIdle || cancel.isError ? null : (cancel.variables ?? null);
  const cancellingJobId =
    cancelTarget &&
    (cancel.isPending ||
      jobs.some((job) => job.id === cancelTarget && isActiveJobStatus(job.status)))
      ? cancelTarget
      : null;

  const stoppingExternalJobKey =
    stop.isPending && stop.variables ? externalJobKey(stop.variables) : null;

  const { mutateAsync: startAsync } = start;
  const { mutateAsync: cancelAsync } = cancel;
  const { mutateAsync: runAsync } = run;
  const { mutateAsync: stopAsync } = stop;
  const { mutateAsync: removeAsync } = remove;

  const startJob = useCallback(
    (jobType: JobType, folderPath: string, body?: JobStartBody, paths?: string[]) =>
      settle(startAsync({ jobType, folderPath, body, paths }), null),
    [startAsync],
  );
  const runWorkflow = useCallback(
    (folderPath: string, name: string, paths?: string[]) =>
      settle(
        runAsync({ folderPath, name, paths }).then((response) => response.jobs),
        null,
      ),
    [runAsync],
  );
  const { mutateAsync: resumeAsync } = resume;
  const resumeWorkflow = useCallback(
    (jobId: string, skippedIds: readonly string[]) =>
      settle(
        resumeAsync({ jobId, skippedIds }).then((response) => response.jobs),
        null,
      ),
    [resumeAsync],
  );
  const resumingJobId = resume.isPending ? (resume.variables?.jobId ?? null) : null;
  const runningFolder = run.isPending ? run.variables?.folderPath : undefined;
  const runningName = run.isPending ? run.variables?.name : undefined;
  const startingWorkflow = useMemo(
    () => (runningFolder && runningName ? { folder: runningFolder, name: runningName } : null),
    [runningFolder, runningName],
  );
  const cancelJobImpl = useCallback(
    (jobId: string) => settle(cancelAsync(jobId), null),
    [cancelAsync],
  );
  const stopExternalJob = useCallback(
    (job: ExternalJob) =>
      settle(
        stopAsync(job).then(() => true),
        false,
      ),
    [stopAsync],
  );
  const cancelVideoExport = useCallback(
    (exportId: string) => {
      cancelExport(exportId).catch((error: unknown) =>
        reportError("Could not cancel the export: ", error),
      );
    },
    [cancelExport, reportError],
  );
  const deleteJobImpl = useCallback(
    (jobId: string) =>
      settle(
        removeAsync(jobId).then(() => true),
        false,
      ),
    [removeAsync],
  );

  const actionsValue = useMemo<JobsActionsContextValue>(
    () => ({
      openDrawer,
      openActivity,
      closeDrawer,
      toggleDrawer,
      showJob,
      clearFocusedJob,
      setShownJobFilter,
      startJob,
      runWorkflow,
      resumeWorkflow,
      cancelJob: cancelJobImpl,
      stopExternalJob,
      cancelVideoExport,
      deleteJob: deleteJobImpl,
      getJobs,
      getExternalJobs,
    }),
    [
      openDrawer,
      openActivity,
      closeDrawer,
      toggleDrawer,
      showJob,
      clearFocusedJob,
      setShownJobFilter,
      startJob,
      runWorkflow,
      resumeWorkflow,
      cancelJobImpl,
      stopExternalJob,
      cancelVideoExport,
      deleteJobImpl,
      getJobs,
      getExternalJobs,
    ],
  );

  const value = useMemo<JobsContextValue>(
    () => ({
      jobs,
      jobsLoaded,
      externalJobs: external.jobs,
      videoExports,
      activeCount,
      seenAtMs,
      unseenCount,
      unseenFailed,
      unseenWarning,
      drawerOpen,
      activityTab,
      setActivityTab,
      startingJob,
      cancellingJobId,
      stoppingExternalJobKey,
      focusedJobId,
      startingWorkflow,
      resumingJobId,
      openDrawer,
      openActivity,
      closeDrawer,
      toggleDrawer,
      showJob,
      clearFocusedJob,
      setShownJobFilter,
      startJob,
      runWorkflow,
      resumeWorkflow,
      cancelJob: cancelJobImpl,
      stopExternalJob,
      cancelVideoExport,
      deleteJob: deleteJobImpl,
    }),
    [
      jobs,
      jobsLoaded,
      external,
      videoExports,
      activeCount,
      seenAtMs,
      unseenCount,
      unseenFailed,
      unseenWarning,
      drawerOpen,
      activityTab,
      setActivityTab,
      startingJob,
      cancellingJobId,
      stoppingExternalJobKey,
      focusedJobId,
      startingWorkflow,
      resumingJobId,
      openDrawer,
      openActivity,
      closeDrawer,
      toggleDrawer,
      showJob,
      clearFocusedJob,
      setShownJobFilter,
      startJob,
      runWorkflow,
      resumeWorkflow,
      cancelJobImpl,
      stopExternalJob,
      cancelVideoExport,
      deleteJobImpl,
    ],
  );

  return (
    <JobsActionsContext.Provider value={actionsValue}>
      <JobsContext.Provider value={value}>{children}</JobsContext.Provider>
    </JobsActionsContext.Provider>
  );
}

export function useJobs() {
  const context = useContext(JobsContext);
  if (!context) {
    throw new Error("useJobs must be used within JobsProvider");
  }
  return context;
}

export function useFolderJob(folderPath: string | undefined) {
  const { jobs } = useJobs();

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
  const { jobs, jobsLoaded } = useJobs();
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
