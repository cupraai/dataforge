import { useCallback, useMemo } from "react";
import { useExternalJobs } from "@/entities/operation/externalJobsQuery";
import { useLiveJobs, useUnseenJobs } from "@/entities/operation/jobQueries";
import { useVideoExports } from "@/entities/project/useVideoExports";
import {
  activeActivityCount,
  buildLiveActivityItems,
  type ActivityItem,
} from "@/features/activity/liveActivity";
import { formatApiError } from "@/shared/api/http";
import { useNotify } from "@/shared/notifications/notifications";
import type {
  ExternalJob,
  ExternalTrainerState,
  Job,
  VideoProjectExportState,
} from "@/shared/types";

export interface LiveActivitySnapshot {
  /** Unified active-first live list covering jobs, running exports, and external training. */
  items: ActivityItem[];
  jobs: Job[];
  jobsLoaded: boolean;
  externalJobs: ExternalJob[];
  externalTrainers: ExternalTrainerState[];
  /** Video exports still rendering; they stay outside job history. */
  videoExports: VideoProjectExportState[];
  activeCount: number;
  seenAtMs: number;
  unseenCount: number;
  unseenFailed: boolean;
  unseenWarning: boolean;
  cancelVideoExport: (exportId: string) => void;
}

export function useLiveActivity({
  listenExports = false,
}: { listenExports?: boolean } = {}): LiveActivitySnapshot {
  const notify = useNotify();
  const { jobs, jobsLoaded } = useLiveJobs();
  const external = useExternalJobs();
  const { exports: allExports, cancel: cancelExport } = useVideoExports({ listen: listenExports });
  const unseen = useUnseenJobs(jobs);

  const videoExports = useMemo(
    () => allExports.filter((item) => item.status === "running"),
    [allExports],
  );

  const items = useMemo(
    () => buildLiveActivityItems(jobs, videoExports, external.jobs),
    [external.jobs, jobs, videoExports],
  );

  const activeCount = useMemo(() => activeActivityCount(items), [items]);

  const cancelVideoExport = useCallback(
    (exportId: string) => {
      cancelExport(exportId).catch((error: unknown) =>
        notify({
          variant: "danger",
          message: `Could not cancel the export: ${formatApiError(error)}`,
        }),
      );
    },
    [cancelExport, notify],
  );

  return {
    items,
    jobs,
    jobsLoaded,
    externalJobs: external.jobs,
    externalTrainers: external.trainers,
    videoExports,
    activeCount,
    seenAtMs: unseen.seenAtMs,
    unseenCount: unseen.unseenCount,
    unseenFailed: unseen.unseenFailed,
    unseenWarning: unseen.unseenWarning,
    cancelVideoExport,
  };
}
