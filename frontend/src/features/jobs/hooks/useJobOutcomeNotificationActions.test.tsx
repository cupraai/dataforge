import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { jobKeys } from "@/features/jobs/lib/jobQueries";
import type { CurrentJobActions } from "@/features/jobs/lib/jobFollowUps";
import type { LiveJobs } from "@/features/jobs/lib/jobsCache";
import { useJobUndoNotifications } from "@/features/jobs/hooks/useJobUndoNotifications";
import { useNotificationHistory } from "@/shared/notifications/notifications";
import type { Job, NotificationRecord } from "@/shared/types";
import { HOME_PATH, job } from "@/test/fixtures";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithProviders } from "@/test/renderWithProviders";
import { useJobOutcomeNotificationActions } from "./useJobOutcomeNotificationActions";

function outcome(jobId: string): NotificationRecord {
  return {
    id: `n-${jobId}`,
    message: "Job finished.",
    variant: "success",
    source: "job",
    job_id: jobId,
    count: 1,
    created_at: "",
    read_at: null,
  };
}

const showJob = vi.fn<(jobId: string) => void>();
const onRetryFailed = vi.fn<(job: Job, paths: string[]) => void>();
const onResolveIssues = vi.fn<() => void>();

/** Seeds the live jobs cache the way the jobs push would, then shows each record's action. */
function Harness({ jobs, actions = {} }: { jobs: Job[]; actions?: Partial<CurrentJobActions> }) {
  const queryClient = useQueryClient();
  useState(() =>
    queryClient.setQueryData<LiveJobs>(jobKeys.live, { jobs, revision: 1, removed: {} }),
  );
  // Registered first, as in the app, so Undo still wins.
  useJobUndoNotifications();
  // A new bag each render, as callers may pass; the hook must not re-register for it.
  useJobOutcomeNotificationActions({
    currentFolder: HOME_PATH,
    actions: { onRetryFailed, ...actions },
    showJob,
  });
  const { actionFor } = useNotificationHistory();
  return (
    <>
      {[...jobs.map((entry) => entry.id), "unknown"].map((id) => {
        const action = actionFor(outcome(id));
        return action ? (
          <button key={id} type="button" onClick={action.run}>
            {`${action.label} (${id})`}
          </button>
        ) : null;
      })}
    </>
  );
}

const failedRun = job({
  id: "failed",
  job_type: "resize",
  status: "completed",
  stats: { success: 2, write_error: 1 },
});

describe("useJobOutcomeNotificationActions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("retries the files that failed, with the job itself", async () => {
    installMockBackend({
      jobResults: {
        failed: [
          {
            path: `${HOME_PATH}\\lake.png`,
            name: "lake.png",
            status: "write_error",
            shared_with: [],
          },
        ],
      },
    });
    const user = userEvent.setup();
    renderWithProviders(<Harness jobs={[failedRun]} />);

    await user.click(await screen.findByRole("button", { name: "Retry 1 failed (failed)" }));

    await waitFor(() => {
      expect(onRetryFailed).toHaveBeenCalledWith(failedRun, [`${HOME_PATH}\\lake.png`]);
    });
  });

  it("offers the review a check job filled before a retry", async () => {
    installMockBackend();
    const check = job({
      id: "check",
      job_type: "verify_captions",
      status: "completed",
      stats: { write_error: 1 },
    });
    const user = userEvent.setup();
    renderWithProviders(
      <Harness jobs={[check]} actions={{ job: check, issueCount: 3, onResolveIssues }} />,
    );

    await user.click(await screen.findByRole("button", { name: "Review 3 issues (check)" }));

    expect(onResolveIssues).toHaveBeenCalled();
  });

  it("shows the job's card otherwise, and keeps Undo first", async () => {
    installMockBackend();
    const done = job({ id: "done", status: "completed", finished_cleanly: true });
    const other = job({ id: "elsewhere", status: "completed", folder: "C:\\Other" });
    const undoable = job({ id: "undoable", status: "completed", undoable: true });
    const user = userEvent.setup();
    renderWithProviders(
      <Harness jobs={[done, { ...other, stats: { write_error: 1 } }, undoable]} />,
    );

    expect(await screen.findByRole("button", { name: "Undo (undoable)" })).toBeInTheDocument();
    // A retry runs in the open folder only.
    expect(screen.getByRole("button", { name: "Show job (elsewhere)" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show job (done)" }));
    await user.click(screen.getByRole("button", { name: "Show job (unknown)" }));

    expect(showJob.mock.calls).toEqual([["done"], ["unknown"]]);
  });
});
