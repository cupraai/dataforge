import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { fetchJobResults } from "@/entities/operation/api/jobs";
import { iconMessageSquareCheck } from "@/shared/icons";
import type { Job } from "@/shared/types";
import { JobCard } from "./JobCard";
import { renderWithQueryClient } from "@/test/queryClient";
import { installMockBackend } from "@/test/mockBackend";

vi.mock("@/entities/operation/api/jobs", () => ({
  fetchJobResults: vi.fn<typeof fetchJobResults>(),
}));

const fetchResults = vi.mocked(fetchJobResults);

const runningJob: Job = {
  generates: false,
  finished_cleanly: false,
  undoable: false,
  id: "job-1",
  folder: "C:\\Photos",
  folder_name: "Photos",
  job_type: "auto_caption",
  status: "running",
  effective_status: "running",
  total: 10,
  processed: 3,
  current_file: null,
  current_name: null,
  stats: {},
  error: null,
  created_at: "2026-01-01T00:00:00Z",
  revision: 1,
  started_at: "2026-01-01T00:00:01Z",
  finished_at: null,
};

beforeEach(() => {
  fetchResults.mockResolvedValue([]);
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  installMockBackend();
});

describe("JobCard", () => {
  it("shows progress for a running job", () => {
    renderWithQueryClient(<JobCard job={runningJob} />);

    const progress = screen.getByRole("progressbar", { name: "Progress for Photos" });
    expect(progress).toHaveAttribute("aria-valuenow", "3");
    expect(progress).toHaveAttribute("aria-valuemax", "10");
  });

  it("shows a queued job waiting, with what it waits for, instead of progress", () => {
    const resize = { ...runningJob, id: "resize", job_type: "resize" as const };
    renderWithQueryClient(
      <JobCard
        job={{ ...runningJob, status: "queued", effective_status: "queued" }}
        queueSpot={{ position: 2, waitsFor: resize }}
      />,
    );

    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(screen.getByText("Queued")).toBeInTheDocument();
    expect(screen.getByText(/Starts after/)).toHaveTextContent("Starts after Resize");
    expect(screen.getByText("2nd in line")).toBeInTheDocument();
  });

  it("draws one part per file and tells what a finished run did in a sentence", () => {
    const mixed: Job = {
      ...runningJob,
      status: "completed",
      effective_status: "completed",
      processed: 10,
      stats: { success: 6, skipped_long: 2, api_error: 2 },
      started_at: "2026-01-01T00:00:00Z",
      finished_at: "2026-01-01T00:00:25Z",
    };

    renderWithQueryClient(<JobCard job={mixed} nowMs={Date.parse("2026-01-01T00:05:25Z")} />);

    expect(screen.getByText("6 files captioned, 2 skipped, 2 failed")).toBeInTheDocument();
    expect(screen.getByText("2 failed")).toHaveClass("job-card__state--warning");
    expect(screen.getByRole("img", { name: "Files of Auto-caption" })).toBeInTheDocument();
    expect(screen.getByText("5 minutes ago")).toBeInTheDocument();
    expect(screen.getByText("took 25s")).toBeInTheDocument();
    expect(fetchResults).not.toHaveBeenCalled();
  });

  it("offers the files of a run without failures behind one small button", async () => {
    const user = userEvent.setup();
    const clean: Job = {
      ...runningJob,
      status: "completed",
      effective_status: "completed",
      processed: 10,
      stats: { success: 10 },
    };
    renderWithQueryClient(<JobCard job={clean} />);

    expect(screen.getByText("Done")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry failed" })).not.toBeInTheDocument();
    const show = screen.getByRole("button", { name: "Show files" });
    await user.click(show);

    expect(screen.getByRole("button", { name: "Hide files" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(fetchResults).toHaveBeenCalled();
  });

  it("retries only the files that failed, without opening the list", async () => {
    const user = userEvent.setup();
    const onRetryFailed = vi.fn<(paths: string[]) => void>();
    fetchResults.mockResolvedValue([
      { path: "C:\\Photos\\done.png", name: "done.png", status: "success", shared_with: [] },
      { path: "C:\\Photos\\bad.png", name: "bad.png", status: "write_error", shared_with: [] },
    ]);
    const failed: Job = {
      ...runningJob,
      status: "completed",
      effective_status: "completed",
      stats: { success: 1, write_error: 1 },
    };
    renderWithQueryClient(<JobCard job={failed} onRetryFailed={onRetryFailed} />);

    await user.click(screen.getByRole("button", { name: "Retry failed" }));

    await waitFor(() => expect(onRetryFailed).toHaveBeenCalledWith(["C:\\Photos\\bad.png"]));
    expect(screen.getByRole("button", { name: "Show files" })).toBeInTheDocument();
  });

  it("opens the list when a retry finds the results gone", async () => {
    const user = userEvent.setup();
    fetchResults.mockRejectedValue(new Error("Job not found"));
    const failed: Job = {
      ...runningJob,
      status: "completed",
      effective_status: "completed",
      stats: { write_error: 1 },
    };
    renderWithQueryClient(<JobCard job={failed} onRetryFailed={vi.fn<() => void>()} />);

    await user.click(screen.getByRole("button", { name: "Retry failed" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("no longer stored");
  });

  it.each(["completed", "failed", "cancelled", "interrupted"] as const)(
    "hides progress when a running job becomes %s",
    (status) => {
      const { rerender } = renderWithQueryClient(<JobCard job={runningJob} />);
      expect(screen.getByRole("progressbar")).toBeInTheDocument();

      rerender(<JobCard job={{ ...runningJob, status }} />);

      expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
      expect(screen.getByText("3 files captioned")).toBeInTheDocument();
    },
  );

  it("shows a spinner on the cancel button while cancellation is in flight", () => {
    renderWithQueryClient(
      <JobCard job={runningJob} onCancel={vi.fn<(jobId: string) => void>()} cancelling />,
    );

    const cancelButton = screen.getByRole("button", { name: "Cancel job for Photos" });
    expect(cancelButton).toBeDisabled();
    expect(cancelButton.querySelector(".app-icon--spin")).toBeInTheDocument();
  });

  it("names the workflow run a job belongs to and its step", () => {
    renderWithQueryClient(
      <JobCard
        job={{
          ...runningJob,
          workflow_run: { id: "r", name: "Prep", step: 2, steps: 3, on_failed_files: "stop" },
        }}
      />,
    );

    expect(screen.getByText("Prep · step 2 of 3")).toBeInTheDocument();
  });

  it("opens the job's folder", async () => {
    const user = userEvent.setup();
    const onOpenFolder = vi.fn<(folderPath: string) => void>();
    renderWithQueryClient(<JobCard job={runningJob} onOpenFolder={onOpenFolder} />);

    await user.tab();
    expect(screen.getByRole("article", { name: /job for Photos$/ })).toHaveFocus();
    await user.keyboard("{Enter}");

    expect(onOpenFolder).toHaveBeenCalledExactlyOnceWith(runningJob.folder);
  });

  it("says which workflow a ComfyUI run used", () => {
    const comfy: Job = { ...runningJob, job_type: "comfy_run", workflow: "upscale_2x" };
    renderWithQueryClient(<JobCard job={comfy} />);

    expect(screen.getByText("upscale_2x")).toBeInTheDocument();
  });

  it("names the file it is working on", () => {
    renderWithQueryClient(<JobCard job={{ ...runningJob, current_name: "lake.png" }} />);

    expect(screen.getByText("3 of 10 files")).toBeInTheDocument();
    expect(screen.getByText("lake.png")).toBeInTheDocument();
  });

  it("offers the follow-ups it was given once the job has finished", async () => {
    const user = userEvent.setup();
    const onReview = vi.fn<() => void>();
    const followUps = [
      { label: "Review 3 issues", icon: iconMessageSquareCheck, onClick: onReview },
    ];
    const finished: Job = { ...runningJob, status: "completed", effective_status: "completed" };

    const { rerender } = renderWithQueryClient(<JobCard job={runningJob} followUps={followUps} />);
    expect(screen.queryByRole("button", { name: "Review 3 issues" })).not.toBeInTheDocument();

    rerender(<JobCard job={finished} followUps={followUps} />);
    await user.click(screen.getByRole("button", { name: "Review 3 issues" }));

    expect(onReview).toHaveBeenCalledTimes(1);
  });

  it("incorporates live step progress into the single JobStrip bar for single-item runs", () => {
    const nowIso = new Date().toISOString();
    const singleComfy: Job = {
      ...runningJob,
      job_type: "comfy_run",
      generates: true,
      workflow: "txt2img",
      total: 1,
      processed: 0,
      step: 8,
      steps: 20,
      seconds_per_step: 2,
      step_updated_at: nowIso,
    };

    const { container } = renderWithQueryClient(<JobCard job={singleComfy} />);

    const progress = screen.getByRole("progressbar", { name: "Progress for Photos" });
    expect(progress).toHaveAttribute("aria-valuenow", "0.4");
    expect(progress).toHaveAttribute("aria-valuemax", "1");
    expect(progress).toHaveAttribute("aria-valuetext", "Step 8 of 20");
    expect(container.querySelectorAll(".progress")).toHaveLength(0);
    expect(screen.getByText("Step 8 of 20")).toBeInTheDocument();
    expect(screen.getByText("~24s left")).toBeInTheDocument();
  });

  it("incorporates live step progress into the active segment of JobStrip for batch runs", () => {
    const batchComfy: Job = {
      ...runningJob,
      job_type: "comfy_run",
      workflow: "upscale_2x",
      total: 5,
      processed: 1,
      stats: { success: 1 },
      step: 10,
      steps: 20,
      seconds_per_step: 2,
      step_updated_at: new Date().toISOString(),
    };

    const { container, rerender } = renderWithQueryClient(<JobCard job={batchComfy} />);

    const progress = screen.getByRole("progressbar", { name: "Progress for Photos" });
    expect(progress).toHaveAttribute("aria-valuenow", "1.5");
    expect(progress).toHaveAttribute("aria-valuemax", "5");
    expect(progress).toHaveAttribute("aria-valuetext", "Step 10 of 20");
    // Only one progress bar: step progress lives inside JobStrip's active segment.
    expect(container.querySelectorAll(".progress")).toHaveLength(0);
    expect(screen.getByText("Step 10 of 20")).toBeInTheDocument();

    rerender(<JobCard job={{ ...batchComfy, step: 20, steps: 20 }} />);
    expect(screen.getByText("Finishing...")).toBeInTheDocument();
    expect(progress).toHaveAttribute("aria-valuenow", "2");
  });
});
