import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { jobKeys } from "@/entities/operation/jobQueries";
import type { CurrentJobActions } from "@/features/activity/jobFollowUps";
import type { LiveJobs } from "@/entities/operation/jobsCache";
import { useJobUndoNotifications } from "@/features/activity/useJobUndoNotifications";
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
function Harness({
  jobs,
  actions = {},
  arriving,
}: {
  jobs: Job[];
  actions?: Partial<CurrentJobActions>;
  /** As a toast asks, before the page has caught up. */
  arriving?: boolean;
}) {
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
        const action = actionFor(outcome(id), arriving);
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

  it("counts what the job found while the page is still behind, and the listing after that", async () => {
    installMockBackend();
    const check = job({
      id: "check",
      job_type: "check_quality",
      status: "completed",
      stats: { success: 12, flagged: 8 },
    });
    const onReviewQuality = vi.fn<() => void>();
    // Neither the job nor any finding has been rendered yet.
    const toast = renderWithProviders(
      <Harness arriving jobs={[check]} actions={{ qualityCount: 0, onReviewQuality }} />,
    );
    expect(
      await screen.findByRole("button", { name: "Review 8 flagged files (check)" }),
    ).toBeInTheDocument();
    toast.unmount();

    const history = renderWithProviders(
      <Harness jobs={[check]} actions={{ job: check, qualityCount: 2, onReviewQuality }} />,
    );
    expect(
      await screen.findByRole("button", { name: "Review 2 flagged files (check)" }),
    ).toBeInTheDocument();
    history.unmount();

    renderWithProviders(
      <Harness jobs={[check]} actions={{ job: check, qualityCount: 0, onReviewQuality }} />,
    );
    expect(await screen.findByRole("button", { name: "Show job (check)" })).toBeInTheDocument();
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

  it("keeps Undo ahead of Show job when job outcomes register from a child component", async () => {
    installMockBackend();
    const undoable = job({
      id: "undoable",
      job_type: "replace_captions",
      status: "completed",
      undoable: true,
    });
    const done = job({
      id: "done",
      job_type: "check_quality",
      status: "completed",
      finished_cleanly: true,
    });
    const failed = job({
      id: "failed",
      job_type: "resize",
      status: "completed",
      stats: { success: 2, write_error: 1 },
    });

    function ChildOutcomes() {
      useJobOutcomeNotificationActions({
        currentFolder: HOME_PATH,
        actions: { onRetryFailed },
        showJob,
      });
      return null;
    }

    function ParentApp({ arriving }: { arriving?: boolean }) {
      const queryClient = useQueryClient();
      useState(() =>
        queryClient.setQueryData<LiveJobs>(jobKeys.live, {
          jobs: [undoable, done, failed],
          revision: 1,
          removed: {},
        }),
      );
      // Matches AppContent + FolderAutomationSync: child effects run before parent effects.
      useJobUndoNotifications();
      const { actionFor } = useNotificationHistory();
      return (
        <>
          <ChildOutcomes />
          {[undoable, done, failed].map((entry) => {
            const action = actionFor(outcome(entry.id), arriving);
            return action ? (
              <button key={entry.id} type="button" onClick={action.run}>
                {`${action.label} (${entry.id})`}
              </button>
            ) : null;
          })}
        </>
      );
    }

    const toastView = renderWithProviders(<ParentApp arriving />);
    expect(await screen.findByRole("button", { name: "Undo (undoable)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show job (done)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry 1 failed (failed)" })).toBeInTheDocument();
    toastView.unmount();

    renderWithProviders(<ParentApp />);
    expect(await screen.findByRole("button", { name: "Undo (undoable)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show job (done)" })).toBeInTheDocument();
  });
});
