import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { foldersMatch } from "@/shared/lib/folderPath";
import { fetchJobResults } from "@/entities/operation/api/jobs";
import { failedCountFromStats, failedResultPaths } from "@/entities/operation/jobFileResults";
import {
  jobReviewFollowUps,
  withFoundCounts,
  type CurrentJobActions,
} from "@/features/activity/jobFollowUps";
import { jobKeys } from "@/entities/operation/jobQueries";
import { isActiveJobStatus } from "@/entities/operation/jobs";
import type { LiveJobs } from "@/entities/operation/jobsCache";
import { VIDEO_EXPORTS_QUERY_KEY } from "@/entities/project/useVideoExports";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import { useNotificationActions, type ToastAction } from "@/shared/notifications/notifications";
import type { Job, NotificationRecord, VideoProjectExportState } from "@/shared/types";

async function retryFailed(job: Job, { actions, showJob }: JobOutcomeNotificationOptions) {
  const paths = failedResultPaths(await fetchJobResults(job.id).catch(() => []));
  // The failed files are gone or the results could not be read: the card says why.
  if (paths.length === 0 || !actions.onRetryFailed) showJob(job.id);
  else actions.onRetryFailed(job, paths);
}

interface JobOutcomeNotificationOptions {
  /** The open folder; reviews and retries only run there. */
  currentFolder: string | undefined;
  actions: Partial<CurrentJobActions>;
  showJob: (jobId: string) => void;
}

/**
 * The next step on a job's notification: review what it found, retry what failed, or else
 * show its card. A toast has room for one action, and Undo is offered before any of these.
 */
export function useJobOutcomeNotificationActions(options: JobOutcomeNotificationOptions) {
  const queryClient = useQueryClient();
  // Read when a toast asks, so the provider stays one function: registering a new one
  // re-renders every consumer, which would hand this hook new options again.
  const optionsRef = useLatestRef(options);

  // Read from the cache, not a render: the outcome's event can land before a re-render.
  const actionFor = useCallback(
    (record: NotificationRecord, arriving = false): ToastAction | undefined => {
      const { currentFolder, actions, showJob } = optionsRef.current;
      const jobId = record.job_id;
      if (!jobId) return undefined;
      const exports = queryClient.getQueryData<VideoProjectExportState[]>(VIDEO_EXPORTS_QUERY_KEY);
      // A finished export opens its file, which the view on screen offers by itself.
      if (record.variant === "success" && exports?.some((item) => item.id === jobId)) {
        return undefined;
      }
      const showCard = { label: "Show job", run: () => showJob(jobId) };
      const jobs = queryClient.getQueryData<LiveJobs>(jobKeys.live)?.jobs ?? [];
      const job = jobs.find((entry) => entry.id === jobId);
      if (!job || isActiveJobStatus(job.status)) return showCard;

      // A toast comes before the render and the listing that know the job and what it found.
      const isLatest =
        foldersMatch(job.folder, currentFolder) &&
        !jobs.some(
          (entry) => foldersMatch(entry.folder, currentFolder) && entry.created_at > job.created_at,
        );
      const [review] = jobReviewFollowUps(
        job,
        arriving && isLatest ? withFoundCounts(job, { ...actions, job }) : actions,
      );
      if (review) return { label: review.label, run: review.onClick };
      const failed = failedCountFromStats(job.stats);
      if (
        failed > 0 &&
        !job.generates &&
        actions.onRetryFailed &&
        foldersMatch(job.folder, currentFolder)
      ) {
        return {
          label: `Retry ${failed} failed`,
          run: () => void retryFailed(job, optionsRef.current),
        };
      }
      return showCard;
    },
    [optionsRef, queryClient],
  );
  // Fallback provider: specific actions like Undo and exports run before general outcomes.
  useNotificationActions("job-outcome", actionFor, -10);
}
