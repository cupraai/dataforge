import { useEffect, useLayoutEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  FOLDER_INSTRUCTIONS_KEY,
  INSTRUCTION_READING_JOB_TYPES,
} from "@/entities/caption/useFolderInstructions";
import {
  useActivityOpen,
  useActivityPanelStore,
  useActivityTab,
} from "@/entities/operation/activityPanelStore";
import { useExternalJobsQuery } from "@/entities/operation/externalJobsQuery";
import { useLiveJobsQuery } from "@/entities/operation/jobQueries";
import { isActiveJobStatus } from "@/entities/operation/jobs";
import { EMPTY_LIVE_JOBS } from "@/entities/operation/jobsCache";
import {
  JOBS_SEEN_AT_KEY,
  nextJobsSeenAt,
  parseJobsSeenAt,
  readJobsSeenAt,
  writeJobsSeenAt,
} from "@/entities/operation/jobSeen";
import { useActivityEvents } from "@/features/activity/useActivityEvents";
import { useStreamConnected } from "@/shared/events/serverEvents";

/**
 * Headless runtime mounted once at app root. Keeps live job/external polling, unified Activity
 * SSE dispatch, cross-tab seen marker sync, and instruction-lock invalidation active even while
 * the Activity panel is closed.
 */
export function ActivitySync() {
  const queryClient = useQueryClient();
  const streamConnected = useStreamConnected();
  const drawerOpen = useActivityOpen();
  const activityTab = useActivityTab();

  const liveQuery = useLiveJobsQuery(streamConnected);
  const externalQuery = useExternalJobsQuery(streamConnected);
  useActivityEvents();

  const jobs = (liveQuery.data ?? EMPTY_LIVE_JOBS).jobs;
  const { refetch: refetchLive } = liveQuery;
  const { refetch: refetchExternal } = externalQuery;

  // Hydrate seen marker lazily on mount so tests can seed localStorage before rendering.
  useEffect(() => {
    const store = useActivityPanelStore.getState();
    if (store.seenAtMs === null) {
      store.setSeenAtMs(readJobsSeenAt());
    }
  }, []);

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
      if (next !== null) {
        useActivityPanelStore.getState().setSeenAtMs(next);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const jobsRef = useRef(jobs);
  useLayoutEffect(() => {
    jobsRef.current = jobs;
  }, [jobs]);

  // Seen on close or tab leave, not open: marking on open erases the markers the user came to read.
  const viewingJobs = drawerOpen && activityTab === "jobs";
  useEffect(() => {
    if (!viewingJobs) return;
    return () => {
      const store = useActivityPanelStore.getState();
      const isShown = store.shownJobFilter ?? undefined;
      const next = nextJobsSeenAt(jobsRef.current, Date.now(), isShown, readJobsSeenAt());
      writeJobsSeenAt(next);
      store.setSeenAtMs(next);
    };
  }, [viewingJobs]);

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

  return null;
}
