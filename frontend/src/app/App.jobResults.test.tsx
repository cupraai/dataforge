import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vite-plus/test";
import { HOME_PATH } from "@/test/fixtures";
import { installMockBackend } from "@/test/mockBackend";
import { renderApp } from "@/test/renderApp";
import type { Job } from "@/shared/types";

const failedJob: Job = {
  generates: false,
  finished_cleanly: false,
  undoable: false,
  id: "job-auto-caption",
  folder: HOME_PATH,
  folder_name: "Photos",
  job_type: "auto_caption",
  status: "completed",
  effective_status: "completed",
  total: 4,
  processed: 4,
  current_file: null,
  current_name: null,
  stats: { total: 4, success: 3, write_error: 1 },
  error: null,
  created_at: "2026-01-01T00:00:00Z",
  revision: 1,
  started_at: "2026-01-01T00:00:01Z",
  finished_at: "2026-01-01T00:01:00Z",
};

function installBackendWithFailedJob() {
  return installMockBackend({
    jobs: [failedJob],
    jobResults: {
      "job-auto-caption": [
        {
          path: HOME_PATH + "\\sunset.png",
          name: "sunset.png",
          status: "success",
          shared_with: [],
        },
        {
          path: HOME_PATH + "\\beach.jpg",
          name: "beach.jpg",
          status: "write_error",
          message: "Permission denied",
          shared_with: [],
        },
        { path: HOME_PATH + "\\waves.mp4", name: "waves.mp4", status: "success", shared_with: [] },
        // Moved or deleted since the job ran.
        { path: HOME_PATH + "\\gone.png", name: "gone.png", status: "success", shared_with: [] },
      ],
    },
  });
}

const captionJob: Job = {
  ...failedJob,
  id: "job-set-captions",
  job_type: "set_captions",
  settings: { caption: "A quiet lake at dawn.", caption_format: "text", overwrite: true },
};

function installBackendWithCaptionJob() {
  return installMockBackend({
    jobs: [captionJob],
    jobResults: {
      "job-set-captions": [
        {
          path: HOME_PATH + "\\beach.jpg",
          name: "beach.jpg",
          status: "write_error",
          message: "Permission denied",
          shared_with: [],
        },
      ],
    },
  });
}

describe("App: job results", () => {
  it("retries the failed files with the settings the job ran with", async () => {
    const user = userEvent.setup();
    installBackendWithCaptionJob();
    renderApp();

    await user.click(await screen.findByRole("button", { name: "Retry 1 failed" }));

    const dialog = await screen.findByRole("dialog", { name: "Set captions" });
    expect(within(dialog).getByRole("textbox", { name: "Caption text" })).toHaveValue(
      "A quiet lake at dawn.",
    );
    expect(
      within(dialog).getByRole("checkbox", { name: "Overwrite existing captions" }),
    ).toBeChecked();
  });

  it("shows a notification's job in the drawer, past a filter that hid it", async () => {
    const user = userEvent.setup();
    const done = { ...captionJob, stats: { total: 4, success: 4 } };
    const stopped = {
      ...captionJob,
      id: "job-stopped",
      job_type: "strip_metadata" as const,
      status: "cancelled" as const,
    };
    installMockBackend({
      jobs: [done, stopped],
      notifications: [
        {
          id: "n-1",
          message: "Set captions completed.",
          variant: "success",
          source: "job",
          job_id: captionJob.id,
          count: 1,
          created_at: "2026-01-01T00:01:00Z",
          read_at: null,
        },
      ],
    });
    renderApp();

    await user.click(await screen.findByRole("button", { name: /^Open automation jobs/ }));
    const status = await screen.findByRole("radiogroup", { name: "Status" });
    await user.click(within(status).getByRole("radio", { name: "Cancelled" }));
    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(screen.getByRole("button", { name: /^Notifications/ }));
    await user.click(await screen.findByRole("button", { name: "Show job" }));

    const card = await screen.findByRole("article", { name: "Set captions job for Photos" });
    await waitFor(() => expect(card).toHaveClass("job-card--marked"));
    // The drawer opened afresh, so its filter row is a new one.
    const reopened = screen.getByRole("radiogroup", { name: "Status" });
    expect(within(reopened).getByRole("radio", { name: "All" })).toBeChecked();
  });

  it("estimates a run from past runs of the job", async () => {
    const user = userEvent.setup();
    installMockBackend({ jobs: [{ ...captionJob, processed: 4, total: 4 }] });
    renderApp();

    await user.click(await screen.findByRole("button", { name: /^Open automation jobs/ }));
    const card = await screen.findByRole("article", { name: "Set captions job for Photos" });
    await user.click(within(card).getByRole("button", { name: "Run Set captions again" }));

    // 59 s for 4 files, so 3 files take about 44 s.
    const dialog = await screen.findByRole("dialog", { name: "Set captions" });
    expect(dialog.querySelector(".dialog-scope__line")).toHaveTextContent(
      "Matching 3 files in Photos · about 44s",
    );
  });

  it("runs a finished job again with its settings on the current scope", async () => {
    const user = userEvent.setup();
    installBackendWithCaptionJob();
    renderApp();

    await user.click(await screen.findByRole("button", { name: /^Open automation jobs/ }));
    const card = await screen.findByRole("article", { name: "Set captions job for Photos" });
    expect(card).toHaveTextContent('"A quiet lake at dawn." · replaces existing captions');
    await user.click(within(card).getByRole("button", { name: "Run Set captions again" }));

    const dialog = await screen.findByRole("dialog", { name: "Set captions" });
    expect(within(dialog).getByRole("textbox", { name: "Caption text" })).toHaveValue(
      "A quiet lake at dawn.",
    );
    // The folder as it is now, not the files the job ran on.
    expect(dialog.querySelector(".dialog-scope__line")).toHaveTextContent(
      "Matching 3 files in Photos",
    );
    expect(within(dialog).getByText(/captions?, which will be replaced\.$/)).toBeInTheDocument();
  });

  it("lists the files a finished job failed on", async () => {
    const user = userEvent.setup();
    installBackendWithFailedJob();
    renderApp();

    await user.click(await screen.findByRole("button", { name: /^Open automation jobs/ }));
    await user.click(await screen.findByRole("button", { name: /^Per-file results/ }));

    const row = await screen.findByText("Permission denied");
    expect(row).toBeInTheDocument();
    expect(screen.getByText("Write error")).toBeInTheDocument();
  });

  it("scopes a retry to the failed files only", async () => {
    const user = userEvent.setup();
    installBackendWithFailedJob();
    renderApp();

    await user.click(await screen.findByRole("button", { name: /^Open automation jobs/ }));
    await user.click(await screen.findByRole("button", { name: /^Per-file results/ }));
    const drawerJobs = screen.getByRole("region", { name: "DataForge jobs" });
    await user.click(await within(drawerJobs).findByRole("button", { name: "Retry 1 failed" }));

    const dialog = await screen.findByRole("dialog", { name: "Auto-caption" });
    expect(dialog.querySelector(".dialog-scope__line")).toHaveTextContent(
      "1 selected file in Photos",
    );
  });

  it("retries the failed files from the progress strip", async () => {
    const user = userEvent.setup();
    installBackendWithFailedJob();
    renderApp();

    await user.click(await screen.findByRole("button", { name: "Retry 1 failed" }));

    const dialog = await screen.findByRole("dialog", { name: "Auto-caption" });
    expect(dialog.querySelector(".dialog-scope__line")).toHaveTextContent(
      "1 selected file in Photos",
    );
  });

  it("opens a failed file from its result row", async () => {
    const user = userEvent.setup();
    installBackendWithFailedJob();
    renderApp();

    await user.click(await screen.findByRole("button", { name: /^Open automation jobs/ }));
    await user.click(await screen.findByRole("button", { name: /^Per-file results/ }));
    await user.click(await screen.findByRole("button", { name: "beach.jpg" }));

    await waitFor(() => {
      expect(screen.getByRole("complementary", { name: "Viewing beach.jpg" })).toBeInTheDocument();
    });
  });

  it("says a file is gone instead of opening another one in its place", async () => {
    const user = userEvent.setup();
    installBackendWithFailedJob();
    renderApp();

    await user.click(await screen.findByRole("button", { name: /^Open automation jobs/ }));
    await user.click(await screen.findByRole("button", { name: /^Per-file results/ }));
    await user.click(await screen.findByRole("button", { name: "gone.png" }));

    expect(await screen.findByText("gone.png is no longer in this folder.")).toBeInTheDocument();
    expect(screen.queryByRole("complementary", { name: /^Viewing / })).not.toBeInTheDocument();
    // The drawer stays open, so the list is still there to pick another file from.
    expect(screen.getByRole("button", { name: "beach.jpg" })).toBeInTheDocument();
  });

  it("says a file is hidden by the filters instead of closing on nothing", async () => {
    const user = userEvent.setup();
    installBackendWithFailedJob();
    renderApp();

    await user.type(
      await screen.findByRole("searchbox", {
        name: "Search files and folders by name or caption",
      }),
      "sunset",
    );
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "View beach.jpg" })).not.toBeInTheDocument();
    });
    await user.click(screen.getByRole("button", { name: /^Open automation jobs/ }));
    await user.click(await screen.findByRole("button", { name: /^Per-file results/ }));
    await user.click(await screen.findByRole("button", { name: "beach.jpg" }));

    expect(
      await screen.findByText("beach.jpg is hidden by the current filters or search."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("complementary", { name: /^Viewing / })).not.toBeInTheDocument();
  });
});
