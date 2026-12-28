import { useMemo } from "react";
import { create } from "zustand";
import { isActiveJobStatus } from "@/entities/operation/jobs";
import { registerStoreReset } from "@/shared/stores/storeRegistry";
import type { Job, OperationId } from "@/shared/types";

export interface StartingJob {
  folder: string;
  jobType: OperationId;
}

export interface StartingWorkflow {
  folder: string;
  name: string;
}

interface JobPendingStoreState {
  startingJob: StartingJob | null;
  startingWorkflow: StartingWorkflow | null;
  resumingJobId: string | null;
  cancelRequestedJobId: string | null;
  cancelInFlight: boolean;
  stoppingExternalJobKey: string | null;
  setStartingJob: (startingJob: StartingJob | null) => void;
  setStartingWorkflow: (startingWorkflow: StartingWorkflow | null) => void;
  setResumingJobId: (jobId: string | null) => void;
  setCancelState: (jobId: string | null, inFlight: boolean) => void;
  setStoppingExternalJobKey: (key: string | null) => void;
}

export const useJobPendingStore = create<JobPendingStoreState>((set) => ({
  startingJob: null,
  startingWorkflow: null,
  resumingJobId: null,
  cancelRequestedJobId: null,
  cancelInFlight: false,
  stoppingExternalJobKey: null,

  setStartingJob(startingJob) {
    set({ startingJob });
  },

  setStartingWorkflow(startingWorkflow) {
    set({ startingWorkflow });
  },

  setResumingJobId(resumingJobId) {
    set({ resumingJobId });
  },

  setCancelState(cancelRequestedJobId, cancelInFlight) {
    set({ cancelRequestedJobId, cancelInFlight });
  },

  setStoppingExternalJobKey(stoppingExternalJobKey) {
    set({ stoppingExternalJobKey });
  },
}));

registerStoreReset(() => {
  useJobPendingStore.setState({
    startingJob: null,
    startingWorkflow: null,
    resumingJobId: null,
    cancelRequestedJobId: null,
    cancelInFlight: false,
    stoppingExternalJobKey: null,
  });
});

export function useStartingJob(): StartingJob | null {
  return useJobPendingStore((state) => state.startingJob);
}

export function useStartingWorkflow(): StartingWorkflow | null {
  return useJobPendingStore((state) => state.startingWorkflow);
}

export function useResumingJobId(): string | null {
  return useJobPendingStore((state) => state.resumingJobId);
}

export function useStoppingExternalJobKey(): string | null {
  return useJobPendingStore((state) => state.stoppingExternalJobKey);
}

/** "Cancelling" lasts until the job leaves queued/running; slow jobs finish the file first. */
export function useCancellingJobId(jobs: readonly Job[]): string | null {
  const cancelRequestedJobId = useJobPendingStore((state) => state.cancelRequestedJobId);
  const cancelInFlight = useJobPendingStore((state) => state.cancelInFlight);
  return useMemo(() => {
    if (!cancelRequestedJobId) return null;
    if (cancelInFlight) return cancelRequestedJobId;
    return jobs.some((job) => job.id === cancelRequestedJobId && isActiveJobStatus(job.status))
      ? cancelRequestedJobId
      : null;
  }, [cancelInFlight, cancelRequestedJobId, jobs]);
}
