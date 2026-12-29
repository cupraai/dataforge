import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { undoJob } from "@/entities/operation/api/jobs";
import { jobKeys } from "@/entities/operation/jobQueries";
import type { LiveJobs } from "@/entities/operation/jobsCache";
import { failureMessage, pathBaseName } from "@/entities/asset/mediaActionMessages";
import { formatApiError } from "@/shared/api/http";
import { formatCount } from "@/shared/lib/format";
import {
  useNotificationActions,
  useNotify,
  type ToastAction,
} from "@/shared/notifications/notifications";
import type { NotificationRecord } from "@/shared/types";

function captions(count: number): string {
  return count === 1 ? "1 caption" : `${formatCount(count)} captions`;
}

/** Restores what a caption job replaced and reports how it went; failed restores offer a retry. */
export function useUndoJob() {
  const notify = useNotify();

  return useCallback(
    async function attempt(jobId: string): Promise<void> {
      try {
        const { restored, changed, failed } = await undoJob(jobId);
        if (restored.length > 0) {
          notify({ variant: "success", message: `Restored ${captions(restored.length)}.` });
        }
        if (changed.length > 0) {
          const names = changed.map(pathBaseName).join(", ");
          notify({ variant: "warning", message: `Kept captions edited since the job: ${names}.` });
        }
        if (failed.length > 0) {
          const failures = failed.map(({ path, detail }) => ({ path, error: detail }));
          notify({
            variant: "danger",
            message: failureMessage("restore", failures),
            action: { label: "Retry", run: () => void attempt(jobId) },
          });
        }
      } catch (error) {
        notify({ variant: "danger", message: `Could not undo the job: ${formatApiError(error)}` });
      }
    },
    [notify],
  );
}

/** Offers to undo a caption job while the server can. */
export function useJobUndoNotifications() {
  const queryClient = useQueryClient();
  const undo = useUndoJob();

  // Read from the cache, not a render: the outcome's event can land before a re-render.
  const actionFor = useCallback(
    (record: NotificationRecord): ToastAction | undefined => {
      const jobId = record.job_id;
      if (!jobId) return undefined;
      const job = queryClient
        .getQueryData<LiveJobs>(jobKeys.live)
        ?.jobs.find((entry) => entry.id === jobId);
      if (!job?.undoable) return undefined;
      return { label: "Undo", run: () => void undo(jobId) };
    },
    [queryClient, undo],
  );
  // Higher priority than general job outcomes so Undo wins regardless of effect mount order.
  useNotificationActions("caption-job-undo", actionFor, 10);
}
