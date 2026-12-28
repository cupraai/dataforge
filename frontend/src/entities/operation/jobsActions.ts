import { createContext, useContext } from "react";
import type { OperationStartSettings } from "@/entities/operation/api/operations";
import type { ExternalJob, Job, JobType } from "@/shared/types";

export type ActivityTab = "jobs" | "training" | "notifications";

/** Stable job actions and ref-backed readers that do not re-render callers on job progress. */
export interface JobsActionsContextValue {
  openDrawer: () => void;
  openActivity: (tab?: ActivityTab) => void;
  closeDrawer: () => void;
  toggleDrawer: () => void;
  /** Opens Activity on Jobs and focuses one job's card, as a notification's Show job does. */
  showJob: (jobId: string) => void;
  clearFocusedJob: () => void;
  /** The drawer's filter, or null when it shows every job; closing marks only shown jobs seen. */
  setShownJobFilter: (isShown: ((job: Job) => boolean) | null) => void;
  startJob: (
    jobType: JobType,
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
  cancelVideoExport: (exportId: string) => void;
  deleteJob: (jobId: string) => Promise<boolean>;
  /** Reads the latest committed jobs list without subscribing the caller to SSE ticks. */
  getJobs: () => Job[];
  /** Reads the latest committed external jobs list without subscribing the caller to SSE ticks. */
  getExternalJobs: () => ExternalJob[];
}

export const JobsActionsContext = createContext<JobsActionsContextValue | null>(null);

export function useJobsActions(): JobsActionsContextValue {
  const context = useContext(JobsActionsContext);
  if (!context) {
    throw new Error("useJobsActions must be used within JobsProvider");
  }
  return context;
}
