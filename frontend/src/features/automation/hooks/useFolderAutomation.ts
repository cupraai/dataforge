import { useCallback, useMemo } from "react";
import { foldersMatch } from "@/features/folder/lib/folderPath";
import { useFolderJob, useJobTransitions, useJobs } from "@/features/jobs/context/JobsContext";
import type { JobType } from "@/shared/types";

export function useFolderAutomation(
  folder: string | undefined,
  reloadFolder: () => Promise<unknown>,
) {
  const {
    jobs,
    startJob,
    cancelJob,
    cancellingJobId,
    startingJob,
    runWorkflow,
    startingWorkflow,
    openDrawer,
  } = useJobs();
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

  const startingJobType = useMemo((): JobType | null => {
    if (!startingJob || !folder) return null;
    if (!foldersMatch(startingJob.folder, folder)) return null;
    return startingJob.jobType;
  }, [folder, startingJob]);

  return {
    /** Every job the app knows of, newest first; past runs pace the dialogs' estimates. */
    jobs,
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
