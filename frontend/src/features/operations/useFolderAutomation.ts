import { useCallback, useMemo } from "react";
import { foldersMatch } from "@/shared/lib/folderPath";
import { useActivityPanelStore } from "@/entities/operation/activityPanelStore";
import {
  useCancellingJobId,
  useStartingJob,
  useStartingWorkflow,
} from "@/entities/operation/jobPendingStore";
import { useFolderJob, useJobTransitions, useLiveJobs } from "@/entities/operation/jobQueries";
import { useJobsActions } from "@/entities/operation/jobsActions";
import type { OperationId } from "@/shared/types";

export function useFolderAutomation(
  folder: string | undefined,
  reloadFolder: () => Promise<unknown>,
) {
  const { jobs } = useLiveJobs();
  const cancellingJobId = useCancellingJobId(jobs);
  const startingJob = useStartingJob();
  const startingWorkflow = useStartingWorkflow();
  const openDrawer = useActivityPanelStore((state) => state.openDrawer);
  const { startJob, cancelJob, runWorkflow, getJobs } = useJobsActions();
  const { job: folderJob, queuedJobs } = useFolderJob(folder);

  const handleTerminalJob = useCallback(
    (folderPath: string) => {
      if (!folder || !foldersMatch(folderPath, folder)) return;
      reloadFolder().catch(() => {
        // Folder refresh failures are surfaced by folder navigation.
      });
    },
    [folder, reloadFolder],
  );

  useJobTransitions(handleTerminalJob);

  const cancelFolderJob = useCallback(() => {
    if (!folderJob) return;
    cancelJob(folderJob.id).catch(() => {
      // Errors are stored in context state.
    });
  }, [cancelJob, folderJob]);

  const startingJobType = useMemo((): OperationId | null => {
    if (!startingJob || !folder) return null;
    if (!foldersMatch(startingJob.folder, folder)) return null;
    return startingJob.jobType;
  }, [folder, startingJob]);

  return {
    /** Reads the latest known jobs on demand so estimates do not churn on SSE ticks. */
    getJobs,
    folderJob,
    queuedJobs,
    startingJobType,
    cancellingJob: folderJob ? cancellingJobId === folderJob.id : false,
    cancelFolderJob,
    startJob,
    runWorkflow,
    startingWorkflow,
    openJobsDrawer: openDrawer,
  };
}
