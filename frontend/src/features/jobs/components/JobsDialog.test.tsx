import type { ComponentProps } from "react";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { fetchTrainingSamples } from "@/features/jobs/api/externalJobs";
import { fetchJobs, undoJob } from "@/features/jobs/api/jobs";
import type * as JobsApi from "@/features/jobs/api/jobs";
import type * as notificationsApi from "@/shared/api/notifications";
import { resetScrollLockManagerForTests } from "@/shared/hooks/scrollLockManager";
import type { ExternalJob, Job, VideoProjectExportState } from "@/shared/types";
import { externalJob as makeExternalJob } from "@/test/fixtures";
import { JobsDialog } from "./JobsDialog";
import { renderWithQueryClient } from "@/test/queryClient";
import { NotificationsProvider } from "@/shared/notifications/NotificationsProvider";
import { installMockBackend } from "@/test/mockBackend";

vi.mock("@/features/jobs/api/externalJobs", () => ({
  fetchTrainingSamples: vi.fn<typeof fetchTrainingSamples>(),
}));

vi.mock("@/features/jobs/api/jobs", async (importOriginal) => ({
  ...(await importOriginal<typeof JobsApi>()),
  fetchJobs: vi.fn<typeof fetchJobs>(),
  undoJob: vi.fn<typeof undoJob>(),
}));

const fetchSamples = vi.mocked(fetchTrainingSamples);
const fetchJobsMock = vi.mocked(fetchJobs);

const captionJob: Job = {
  generates: false,
  finished_cleanly: false,
  undoable: false,
  id: "job-2",
  folder: "C:\\datasets\\landscapes",
  folder_name: "landscapes",
  job_type: "auto_caption",
  status: "running",
  effective_status: "running",
  total: 10,
  processed: 3,
  stats: {},
  created_at: "2026-01-01T00:00:00.000Z",
  revision: 1,
  started_at: "2026-01-01T00:00:01.000Z",
};

const externalJob = makeExternalJob({
  id: "ostris-1",
  step: 500,
  total_steps: 1000,
  dataset_folder: "C:\\datasets\\landscapes",
  dataset_folder_name: "landscapes",
});

const jobsContext = {
  jobs: [] as Job[],
  externalJobs: [] as ExternalJob[],
  videoExports: [] as VideoProjectExportState[],
  cancelVideoExport: vi.fn<(exportId: string) => void>(),
  drawerOpen: true,
  closeDrawer: vi.fn<() => void>(),
  cancelJob: vi.fn<(jobId: string) => Promise<Job | null>>(),
  cancellingJobId: null,
  stoppingExternalJobKey: null,
  stopExternalJob: vi.fn<(job: ExternalJob) => Promise<boolean>>(),
  deleteJob: vi.fn<(jobId: string) => Promise<boolean>>(),
  seenAtMs: 0,
  setShownJobFilter: vi.fn<(isShown: ((job: Job) => boolean) | null) => void>(),
};

// The drawer's Undo reports through notifications; their feed is not under test here.
vi.mock("@/shared/api/notifications", () => ({
  fetchNotifications: vi.fn<typeof notificationsApi.fetchNotifications>(async () => []),
  postNotification: vi.fn<typeof notificationsApi.postNotification>(() => new Promise(() => {})),
  markNotificationsRead: vi.fn<typeof notificationsApi.markNotificationsRead>(async () => []),
  clearNotifications: vi.fn<typeof notificationsApi.clearNotifications>(async () => []),
}));

vi.mock("@/features/jobs/context/JobsContext", () => ({
  useJobs: () => jobsContext,
}));

function renderDrawer(
  jobs: Job[],
  externalJobs: ExternalJob[] = [],
  currentActions?: ComponentProps<typeof JobsDialog>["currentActions"],
) {
  jobsContext.jobs = jobs;
  jobsContext.externalJobs = externalJobs;
  return renderWithQueryClient(
    <NotificationsProvider>
      <JobsDialog
        currentFolder="C:\\datasets\\landscapes"
        onOpenFolder={vi.fn<(folderPath: string) => void>()}
        currentActions={currentActions}
      />
    </NotificationsProvider>,
  );
}

beforeEach(() => {
  jobsContext.drawerOpen = true;
  jobsContext.seenAtMs = 0;
  jobsContext.videoExports = [];
  fetchSamples.mockResolvedValue({ samples: [], unit: "step", position: null, available: true });
  fetchJobsMock.mockResolvedValue({ jobs: [], active_count: 0, total: 0, revision: 1 });
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  resetScrollLockManagerForTests();
});

beforeEach(() => {
  installMockBackend();
});

describe("JobsDialog", () => {
  it("shows a running video export beside the jobs, where it can be cancelled", async () => {
    const user = userEvent.setup();
    jobsContext.videoExports = [
      {
        id: "export-1",
        folder: "C:\\datasets\\landscapes",
        status: "running",
        progress: 0.4,
        output_path: "C:\\datasets\\landscapes\\trip-edited.mp4",
        output_name: "trip-edited.mp4",
        project_name: "Trip",
        started_at: "2026-01-01T00:00:00.000Z",
      },
    ];

    renderDrawer([]);

    const section = screen.getByRole("region", { name: "Video exports" });
    const card = within(section).getByRole("article", { name: "video export trip-edited.mp4" });
    expect(
      within(card).getByRole("progressbar", { name: "Progress for trip-edited.mp4" }),
    ).toHaveAttribute("aria-valuenow", "40");
    expect(screen.getByText("1 running")).toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: "Cancel export trip-edited.mp4" }));

    expect(jobsContext.cancelVideoExport).toHaveBeenCalledWith("export-1");
  });

  describe("history", () => {
    const finishedCaption: Job = {
      ...captionJob,
      status: "completed",
      effective_status: "completed",
      processed: 10,
    };
    const olderWatermark: Job = {
      ...captionJob,
      id: "job-old",
      job_type: "watermark",
      status: "failed",
      effective_status: "failed",
      created_at: "2025-12-01T00:00:00.000Z",
    };

    it("lists stored runs the live list no longer carries", async () => {
      fetchJobsMock.mockResolvedValue({
        jobs: [olderWatermark],
        active_count: 0,
        total: 1,
        revision: 1,
      });

      renderDrawer([finishedCaption]);

      expect(await screen.findByLabelText("Watermark job for landscapes")).toBeInTheDocument();
      expect(screen.getByLabelText("Auto-caption job for landscapes")).toBeInTheDocument();
    });

    it("drops a stored run once it is deleted, though the live list never carried it", async () => {
      const user = userEvent.setup();
      fetchJobsMock
        .mockResolvedValueOnce({ jobs: [olderWatermark], active_count: 0, total: 1, revision: 1 })
        .mockResolvedValue({ jobs: [], active_count: 0, total: 0, revision: 1 });
      jobsContext.deleteJob.mockResolvedValue(true);

      renderDrawer([]);
      await user.click(await screen.findByLabelText("Delete job for landscapes"));

      await waitFor(() =>
        expect(screen.queryByLabelText("Watermark job for landscapes")).not.toBeInTheDocument(),
      );
      expect(jobsContext.deleteJob).toHaveBeenCalledTimes(1);
    });

    it("drops a stored run the server no longer has when its delete fails", async () => {
      const user = userEvent.setup();
      fetchJobsMock
        .mockResolvedValueOnce({ jobs: [olderWatermark], active_count: 0, total: 1, revision: 1 })
        .mockResolvedValue({ jobs: [], active_count: 0, total: 0, revision: 1 });
      jobsContext.deleteJob.mockResolvedValue(false);

      renderDrawer([]);
      await user.click(await screen.findByLabelText("Delete job for landscapes"));

      await waitFor(() =>
        expect(screen.queryByLabelText("Watermark job for landscapes")).not.toBeInTheDocument(),
      );
    });

    it("sends the chosen filters and hides live jobs that do not match", async () => {
      const user = userEvent.setup();
      renderDrawer([finishedCaption]);

      await user.click(screen.getByRole("button", { name: "Type: All types" }));
      await user.click(screen.getByRole("menuitemcheckbox", { name: "Watermark" }));
      await user.click(screen.getByRole("menuitemcheckbox", { name: "Strip metadata" }));
      expect(screen.getByRole("button", { name: "Type: 2 types" })).toBeInTheDocument();
      await user.keyboard("{Escape}");
      // Escape closes the menu, not the drawer under it.
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
      expect(jobsContext.closeDrawer).not.toHaveBeenCalled();

      await user.click(screen.getByRole("radio", { name: "Failed" }));
      await user.click(screen.getByRole("button", { name: "This folder" }));

      await waitFor(() =>
        expect(fetchJobsMock).toHaveBeenLastCalledWith(
          expect.objectContaining({
            offset: 0,
            jobTypes: ["watermark", "strip_metadata"],
            status: "failed",
            // JSX attribute strings keep their backslashes, so this is what the drawer received.
            folder: "C:\\\\datasets\\\\landscapes",
          }),
        ),
      );
      expect(screen.queryByLabelText("Auto-caption job for landscapes")).not.toBeInTheDocument();
      expect(await screen.findByText("No jobs match these filters.")).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Clear filters" }));
      expect(await screen.findByLabelText("Auto-caption job for landscapes")).toBeInTheDocument();
    });

    it("clears a type filter with All types", async () => {
      const user = userEvent.setup();
      renderDrawer([finishedCaption]);

      await user.click(screen.getByRole("button", { name: "Type: All types" }));
      await user.click(screen.getByRole("menuitemcheckbox", { name: "Watermark" }));
      expect(screen.getByRole("button", { name: "Type: Watermark" })).toBeInTheDocument();

      await user.click(screen.getByRole("menuitemcheckbox", { name: "All types" }));

      expect(screen.getByRole("button", { name: "Type: All types" })).toBeInTheDocument();
    });

    it("saves filter changes to the server", async () => {
      const fetchMock = vi.fn<typeof fetch>((_url, init) =>
        Promise.resolve(Response.json(init?.body ? JSON.parse(String(init.body)) : {})),
      );
      vi.stubGlobal("fetch", fetchMock);
      const user = userEvent.setup();
      renderDrawer([finishedCaption]);

      await user.click(screen.getByRole("radio", { name: "Failed" }));

      await waitFor(() =>
        expect(fetchMock).toHaveBeenCalledWith(
          "/api/preferences/ui",
          expect.objectContaining({
            method: "PUT",
            body: JSON.stringify({
              jobs_drawer_filters: { job_types: [], status: "failed", folder: "all" },
            }),
          }),
        ),
      );
    });

    it("keeps a filter whose save fails, without saying anything about it", async () => {
      const fetchMock = vi.fn<() => Promise<never>>(() =>
        Promise.reject(new TypeError("Failed to fetch")),
      );
      vi.stubGlobal("fetch", fetchMock);
      const user = userEvent.setup();
      renderDrawer([finishedCaption]);

      await user.click(screen.getByRole("radio", { name: "Failed" }));

      await waitFor(() =>
        expect(fetchMock).toHaveBeenCalledWith(
          "/api/preferences/ui",
          expect.objectContaining({ method: "PUT" }),
        ),
      );
      expect(screen.getByRole("radio", { name: "Failed" })).toBeChecked();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
      expect(screen.queryByText(/sav(e|ing)/i)).not.toBeInTheDocument();
    });

    it("opens with the saved filters", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(() =>
          Promise.resolve(
            Response.json({
              show_automation_specs: false,
              theme: "system",
              keep_candidate_metadata: true,
              jobs_drawer_filters: { job_types: ["watermark"], status: "all", folder: "all" },
              gallery_cards: {
                small_caption_lines: 2,
                large_caption_lines: 4,
                megapixels: true,
                large_aspect_ratio: true,
                list_caption_preview: false,
              },
              editor: {
                line_wrap: true,
                line_numbers: true,
                caption_spellcheck: true,
                caption_spellcheck_language: "en-US",
                caption_suggestions: true,
              },
            }),
          ),
        ),
      );
      renderDrawer([finishedCaption]);

      expect(await screen.findByRole("button", { name: "Type: Watermark" })).toBeInTheDocument();
      await waitFor(() =>
        expect(fetchJobsMock).toHaveBeenLastCalledWith(
          expect.objectContaining({ jobTypes: ["watermark"] }),
        ),
      );
    });

    it("offers to clear filters that hide every local job beside an external one", async () => {
      const user = userEvent.setup();
      renderDrawer([finishedCaption], [externalJob]);

      await user.click(screen.getByRole("radio", { name: "Failed" }));

      const localSection = await screen.findByRole("region", { name: "DataForge jobs" });
      expect(localSection).toHaveTextContent("No jobs match these filters.");

      await user.click(screen.getByRole("button", { name: "Clear filters" }));
      expect(await screen.findByLabelText("Auto-caption job for landscapes")).toBeInTheDocument();
    });

    it("tells the jobs context which jobs a filter hides, so closing keeps them new", async () => {
      const user = userEvent.setup();
      renderDrawer([finishedCaption]);
      expect(jobsContext.setShownJobFilter).toHaveBeenLastCalledWith(null);

      await user.click(screen.getByRole("radio", { name: "Failed" }));

      const isShown = jobsContext.setShownJobFilter.mock.lastCall?.[0];
      expect(isShown?.(finishedCaption)).toBe(false);
      expect(isShown?.({ ...finishedCaption, status: "failed", effective_status: "failed" })).toBe(
        true,
      );
    });

    it("restores the filters chosen earlier in the session", async () => {
      const user = userEvent.setup();
      const first = renderDrawer([finishedCaption]);
      await user.click(screen.getByRole("radio", { name: "Failed" }));
      first.unmount();
      fetchJobsMock.mockClear();

      renderDrawer([finishedCaption]);

      expect(screen.getByRole("radio", { name: "Failed" })).toBeChecked();
      await waitFor(() =>
        expect(fetchJobsMock).toHaveBeenCalledWith(expect.objectContaining({ status: "failed" })),
      );
    });

    it("loads the next page on demand", async () => {
      const user = userEvent.setup();
      const firstPage = Array.from({ length: 50 }, (_, index) => ({
        ...finishedCaption,
        id: `page-1-${index}`,
      }));
      fetchJobsMock
        .mockResolvedValueOnce({ jobs: firstPage, active_count: 0, total: 51, revision: 1 })
        .mockResolvedValueOnce({ jobs: [olderWatermark], active_count: 0, total: 51, revision: 1 });

      renderDrawer([finishedCaption]);

      expect(await screen.findByText("Showing 50 of 51")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Load more" }));

      expect(await screen.findByLabelText("Watermark job for landscapes")).toBeInTheDocument();
      expect(fetchJobsMock).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 50 }));
      expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
    });
  });

  it("slides out before leaving the DOM", () => {
    const { rerender } = renderDrawer([captionJob]);
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    // Re-render the same tree, or the closing phase never starts.
    jobsContext.drawerOpen = false;
    rerender(
      <NotificationsProvider>
        <JobsDialog
          currentFolder="C:\\datasets\\landscapes"
          onOpenFolder={vi.fn<(folderPath: string) => void>()}
        />
      </NotificationsProvider>,
    );

    const panel = screen.getByRole("dialog");
    expect(panel.querySelector(".dialog-panel")).toHaveClass("dialog-panel--exit");

    fireEvent.animationEnd(panel.querySelector(".dialog-panel") as HTMLElement);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("lists DataForge's own jobs in their own section beside external runs", () => {
    renderDrawer([captionJob], [externalJob]);

    const local = screen.getByLabelText("DataForge jobs");
    expect(local.querySelectorAll(".job-card")).toHaveLength(1);
    expect(within(local).getByLabelText("Auto-caption job for landscapes")).toBeInTheDocument();
  });

  it("gives each trainer its own section", () => {
    const fizgigRun = makeExternalJob({
      provider: "fizgig",
      id: "run:0123456789ab",
      name: "sample_train_v1",
      dataset_folder: "C:\\datasets\\portraits",
    });

    renderDrawer([], [externalJob, fizgigRun]);

    const toolkit = screen.getByRole("region", { name: "AI-Toolkit jobs" });
    const fizgig = screen.getByRole("region", { name: "Fizgig jobs" });
    expect(within(toolkit).getAllByRole("article")).toHaveLength(1);
    expect(within(fizgig).getAllByRole("article")).toHaveLength(1);
    expect(within(fizgig).getByText("Fizgig")).toBeInTheDocument();
  });

  it("stops the run on its own trainer", async () => {
    const user = userEvent.setup();
    jobsContext.stopExternalJob.mockResolvedValue(true);
    const fizgigRun = makeExternalJob({ provider: "fizgig", id: "run:0123456789ab" });

    renderDrawer([], [fizgigRun]);
    await user.click(screen.getByRole("button", { name: "Stop job sample_train_v1" }));

    expect(jobsContext.stopExternalJob).toHaveBeenCalledExactlyOnceWith(fizgigRun);
  });

  it("stands down while a sample lightbox is open above it", async () => {
    const user = userEvent.setup();
    fetchSamples.mockResolvedValue({
      samples: [
        {
          path: "C:\\AI-Toolkit\\output\\sample_train_v1\\samples\\1__000000200_0.jpg",
          name: "1__000000200_0.jpg",
          prompt: "a mountain lake at sunrise",
        },
      ],
      unit: "step",
      position: 200,
      available: true,
    });

    const { baseElement } = renderDrawer([], [externalJob]);
    const panel = baseElement.querySelector("dialog.jobs-dialog")!;

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "View training sample 1 of 1" }),
      ).toBeInTheDocument(),
    );
    await user.click(screen.getByRole("button", { name: "View training sample 1 of 1" }));

    expect(panel).toHaveAttribute("inert");
    expect(panel).toHaveAttribute("aria-hidden", "true");

    await user.keyboard("{Escape}");
    expect(jobsContext.closeDrawer).not.toHaveBeenCalled();

    expect(
      screen.queryByRole("dialog", { name: "Training sample 1 of 1" }),
    ).not.toBeInTheDocument();
    expect(panel).not.toHaveAttribute("inert");
  });

  it("asks before cancelling a running job from its card", async () => {
    const user = userEvent.setup();
    jobsContext.cancelJob.mockResolvedValue(null);
    const { baseElement } = renderDrawer([captionJob]);
    const panel = baseElement.querySelector("dialog.jobs-dialog")!;

    await user.click(screen.getByRole("button", { name: "Cancel job for landscapes" }));
    const confirm = screen.getByRole("alertdialog", { name: "Cancel auto-caption job?" });
    expect(panel).toHaveAttribute("inert");
    expect(jobsContext.cancelJob).not.toHaveBeenCalled();

    await user.click(within(confirm).getByRole("button", { name: "Cancel job" }));

    expect(jobsContext.cancelJob).toHaveBeenCalledWith("job-2");
    expect(screen.queryByRole("alertdialog", { name: "Cancel auto-caption job?" })).toBeNull();
  });

  it("warns that cancelling a running job also cancels the jobs queued behind it", async () => {
    const user = userEvent.setup();
    const queued = {
      ...captionJob,
      id: "job-3",
      status: "queued" as const,
      job_type: "resize" as const,
    };
    renderDrawer([captionJob, queued]);

    const cancelButtons = screen.getAllByRole("button", { name: "Cancel job for landscapes" });
    const running = cancelButtons.find((button) =>
      button.closest(".job-card")?.textContent?.includes("Auto-caption"),
    );
    await user.click(running!);
    const confirm = screen.getByRole("alertdialog", { name: "Cancel auto-caption job?" });
    expect(confirm).toHaveTextContent("The job queued after it is cancelled too.");
  });

  it("shows each queued job's place in line and what it waits for without a progress bar", () => {
    const firstQueued: Job = {
      ...captionJob,
      id: "job-3",
      job_type: "resize",
      status: "queued",
      effective_status: "queued",
      processed: 0,
      created_at: "2026-01-01T00:01:00.000Z",
      started_at: null,
    };
    const secondQueued: Job = {
      ...captionJob,
      id: "job-4",
      job_type: "strip_metadata",
      status: "queued",
      effective_status: "queued",
      processed: 0,
      created_at: "2026-01-01T00:02:00.000Z",
      started_at: null,
    };

    renderDrawer([secondQueued, captionJob, firstQueued]);

    const firstCard = screen.getByRole("article", { name: "Resize job for landscapes" });
    expect(within(firstCard).getByText("Next up")).toBeInTheDocument();
    expect(within(firstCard).getByText(/Starts after/)).toHaveTextContent(
      "Starts after Auto-caption",
    );
    expect(within(firstCard).queryByRole("progressbar")).not.toBeInTheDocument();

    const secondCard = screen.getByRole("article", { name: "Strip metadata job for landscapes" });
    expect(within(secondCard).getByText("2nd in line")).toBeInTheDocument();
    expect(within(secondCard).getByText(/Starts after/)).toHaveTextContent("Starts after Resize");
    expect(within(secondCard).queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it("undoes a finished caption job from its card", async () => {
    const user = userEvent.setup();
    vi.mocked(undoJob).mockResolvedValue({ restored: ["a.png"], changed: [], failed: [] });
    renderDrawer([
      { ...captionJob, status: "completed", effective_status: "completed", undoable: true },
    ]);

    await user.click(screen.getByRole("button", { name: "Undo job for landscapes" }));

    expect(undoJob).toHaveBeenCalledWith("job-2");
    expect(await screen.findByText("Restored 1 caption.")).toBeInTheDocument();
  });

  it("offers no Undo once a job can no longer be undone", () => {
    renderDrawer([{ ...captionJob, status: "completed", effective_status: "completed" }]);

    expect(screen.queryByRole("button", { name: "Undo job for landscapes" })).toBeNull();
  });

  it("keeps a running job when the cancel is declined", async () => {
    const user = userEvent.setup();
    renderDrawer([captionJob]);

    await user.click(screen.getByRole("button", { name: "Cancel job for landscapes" }));
    const confirm = screen.getByRole("alertdialog", { name: "Cancel auto-caption job?" });
    await user.click(within(confirm).getByRole("button", { name: "Keep running" }));

    expect(screen.queryByRole("alertdialog", { name: "Cancel auto-caption job?" })).toBeNull();
    expect(jobsContext.cancelJob).not.toHaveBeenCalled();
  });

  it("keeps the summary line when filters hide every job", async () => {
    const user = userEvent.setup();
    renderDrawer([{ ...captionJob, status: "completed", effective_status: "completed" }]);
    expect(screen.getByText("Nothing running")).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "Failed" }));

    expect(await screen.findByText("No jobs match these filters.")).toBeInTheDocument();
    expect(screen.getByText("Nothing running")).toBeInTheDocument();
  });

  describe("sections", () => {
    const at = (iso: string) => ({ finished_at: iso, created_at: iso, started_at: iso });
    const doneJob = (id: string, jobType: Job["job_type"], finishedAt: string): Job => ({
      ...captionJob,
      ...at(finishedAt),
      id,
      job_type: jobType,
      status: "completed",
      effective_status: "completed",
      processed: 10,
    });

    it("splits running, new and older jobs, and marks only the unseen ones", () => {
      const seen = doneJob("seen", "watermark", "2026-01-01T00:00:00.000Z");
      const unseen = doneJob("unseen", "find_duplicates", "2026-01-03T00:00:00.000Z");
      jobsContext.seenAtMs = Date.parse("2026-01-02T00:00:00.000Z");

      renderDrawer([captionJob, unseen, seen]);

      const running = screen.getByRole("region", { name: /^Running/ });
      const fresh = screen.getByRole("region", { name: /^New/ });
      expect(within(running).getByLabelText("Auto-caption job for landscapes")).toBeInTheDocument();
      expect(within(fresh).getByLabelText("Find duplicates job for landscapes")).toHaveTextContent(
        "New",
      );
      expect(screen.getByLabelText("Watermark job for landscapes")).not.toHaveTextContent("New");
      expect(screen.getByText("1 running · 1 new")).toBeInTheDocument();
    });

    it("offers the folder's review queues on its latest job only", async () => {
      const user = userEvent.setup();
      const onResolveIssues = vi.fn<() => void>();
      // The drawer's JSX attribute keeps both backslashes, so the jobs must too to match it.
      const folder = "C:\\\\datasets\\\\landscapes";
      const latest = {
        ...doneJob("latest", "verify_captions", "2026-01-03T00:00:00.000Z"),
        folder,
      };
      const older = { ...doneJob("older", "verify_captions", "2026-01-02T00:00:00.000Z"), folder };

      renderDrawer([latest, older], [], { job: latest, issueCount: 3, onResolveIssues });

      const buttons = screen.getAllByRole("button", { name: "Review 3 issues" });
      expect(buttons).toHaveLength(1);
      await user.click(buttons[0]);

      expect(jobsContext.closeDrawer).toHaveBeenCalled();
      expect(onResolveIssues).toHaveBeenCalledTimes(1);
    });

    it("offers the quality review after a quality check", async () => {
      const user = userEvent.setup();
      const folder = "C:\\\\datasets\\\\landscapes";
      const check = { ...doneJob("check", "check_quality", "2026-01-03T00:00:00.000Z"), folder };
      const onReviewQuality = vi.fn<() => void>();

      renderDrawer([check], [], { job: check, qualityCount: 4, onReviewQuality });
      await user.click(screen.getByRole("button", { name: "Review 4 flagged files" }));

      expect(jobsContext.closeDrawer).toHaveBeenCalled();
      expect(onReviewQuality).toHaveBeenCalledTimes(1);
    });

    it("offers candidate review after a ComfyUI run that edited files, not one that generated", () => {
      const folder = "C:\\\\datasets\\\\landscapes";
      const edit = { ...doneJob("edit", "comfy_run", "2026-01-03T00:00:00.000Z"), folder };
      const onReviewCandidates = vi.fn<() => void>();

      const { unmount } = renderDrawer([edit], [], {
        job: edit,
        candidateCount: 2,
        onReviewCandidates,
      });
      expect(screen.getByRole("button", { name: "Review 2 candidates" })).toBeInTheDocument();
      unmount();

      // Candidates already waiting in staging belong to an earlier edit, not to this run.
      const generation = { ...edit, generates: true };
      renderDrawer([generation], [], { job: generation, candidateCount: 2, onReviewCandidates });
      expect(screen.queryByRole("button", { name: /Review 2 candidates/ })).not.toBeInTheDocument();
    });
  });
});
