import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { fetchJobResults } from "@/features/jobs/api/jobs";
import { iconMessageCheck } from "@/shared/icons";
import type { Job } from "@/shared/types";
import { JobCard } from "./JobCard";
import { renderWithQueryClient } from "@/test/queryClient";
import { installMockBackend } from "@/test/mockBackend";

vi.mock("@/features/jobs/api/jobs", () => ({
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

    expect(screen.getByRole("progressbar", { name: "Progress for Photos" })).toHaveAttribute(
      "aria-valuenow",
      "30",
    );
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

  it.each(["completed", "failed", "cancelled", "interrupted"] as const)(
    "hides progress when a running job becomes %s",
    (status) => {
      const { rerender } = renderWithQueryClient(<JobCard job={runningJob} />);
      expect(screen.getByRole("progressbar")).toBeInTheDocument();

      rerender(<JobCard job={{ ...runningJob, status }} />);

      expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
      expect(screen.getByRole("figure", { name: "Outcome: 3 done" })).toBeInTheDocument();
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

  it("opens the job's folder from anywhere on the card, but not from its other buttons", async () => {
    const user = userEvent.setup();
    const onOpenFolder = vi.fn<(folderPath: string) => void>();
    const onCancel = vi.fn<(jobId: string) => void>();
    renderWithQueryClient(
      <JobCard job={runningJob} onOpenFolder={onOpenFolder} onCancel={onCancel} />,
    );

    await user.click(screen.getByRole("button", { name: "Cancel job for Photos" }));
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onOpenFolder).not.toHaveBeenCalled();

    await user.click(screen.getByRole("progressbar", { name: "Progress for Photos" }));
    expect(onOpenFolder).toHaveBeenCalledExactlyOnceWith(runningJob.folder);
  });

  it("shows how long a finished job took where the estimate used to be", () => {
    const cancelledJob: Job = {
      ...runningJob,
      status: "cancelled",
      effective_status: "cancelled",
      started_at: "2026-01-01T00:00:00Z",
      finished_at: "2026-01-01T00:01:15Z",
    };

    const { container } = renderWithQueryClient(<JobCard job={cancelledJob} />);

    expect(container.querySelector(".job-card__remaining")).toHaveTextContent("Took 1 min 15s");
  });

  it("says which workflow a ComfyUI run used", () => {
    const comfy: Job = { ...runningJob, job_type: "comfy_run", workflow: "upscale_2x" };
    renderWithQueryClient(<JobCard job={comfy} />);

    expect(screen.getByText("Workflow")).toBeInTheDocument();
    expect(screen.getByText("upscale_2x")).toBeInTheDocument();
  });

  it("fetches and shows ComfyUI output on demand without opening the folder", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn<typeof fetch>((input) => {
      if (String(input) === "/api/automation/comfy-process/logs") {
        return Promise.resolve(
          Response.json({ lines: ["Phase 3: VAE decoding", "Saved output.png"], available: true }),
        );
      }
      return Promise.resolve(new Response("Not found", { status: 404 }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const onOpenFolder = vi.fn<(folderPath: string) => void>();
    const comfy: Job = { ...runningJob, job_type: "comfy_run", workflow: "upscale_2x" };

    renderWithQueryClient(<JobCard job={comfy} onOpenFolder={onOpenFolder} />);

    const toggle = await screen.findByRole("button", { name: "ComfyUI output" });
    await user.click(toggle);

    const region = screen.getByRole("region", { name: "ComfyUI output" });
    expect(region).toHaveTextContent("Phase 3: VAE decoding");
    expect(region).toHaveTextContent("Saved output.png");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/automation/comfy-process/logs",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(onOpenFolder).not.toHaveBeenCalled();

    await user.click(region);
    expect(onOpenFolder).not.toHaveBeenCalled();
  });

  it("names the file it is working on", () => {
    renderWithQueryClient(<JobCard job={{ ...runningJob, current_name: "lake.png" }} />);

    expect(screen.getByText("3 of 10 files")).toBeInTheDocument();
    expect(screen.getByText("lake.png")).toBeInTheDocument();
  });

  it("breaks a finished run down by outcome without fetching its results", () => {
    const mixed: Job = {
      ...runningJob,
      status: "completed",
      effective_status: "completed",
      processed: 10,
      stats: { success: 6, skipped_long: 2, api_error: 2 },
      started_at: "2026-01-01T00:00:00Z",
      finished_at: "2026-01-01T00:00:25Z",
    };

    renderWithQueryClient(<JobCard job={mixed} />);

    expect(
      screen.getByRole("figure", { name: "Outcome: 6 done, 2 skipped, 2 failed" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Took 25s")).toBeInTheDocument();
    expect(screen.getByText("2.5 s/file")).toBeInTheDocument();
    expect(fetchResults).not.toHaveBeenCalled();
  });

  it("says when it finished and flags a run nobody has seen yet", () => {
    const finished: Job = {
      ...runningJob,
      status: "completed",
      effective_status: "completed",
      finished_at: "2026-01-01T00:10:00Z",
    };

    renderWithQueryClient(
      <JobCard job={finished} isNew nowMs={Date.parse("2026-01-01T00:15:00Z")} />,
    );

    expect(screen.getByText("New")).toBeInTheDocument();
    expect(screen.getByText("Finished 5 minutes ago")).toBeInTheDocument();
  });

  it("offers the follow-ups it was given once the job has finished", async () => {
    const user = userEvent.setup();
    const onReview = vi.fn<() => void>();
    const followUps = [{ label: "Review 3 issues", icon: iconMessageCheck, onClick: onReview }];
    const finished: Job = { ...runningJob, status: "completed", effective_status: "completed" };

    const { rerender } = renderWithQueryClient(<JobCard job={runningJob} followUps={followUps} />);
    expect(screen.queryByRole("button", { name: "Review 3 issues" })).not.toBeInTheDocument();

    rerender(<JobCard job={finished} followUps={followUps} />);
    await user.click(screen.getByRole("button", { name: "Review 3 issues" }));

    expect(onReview).toHaveBeenCalledTimes(1);
  });
});
