import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { externalJob, HOME_PATH, job } from "@/test/fixtures";
import { installMockBackend } from "@/test/mockBackend";
import { renderApp } from "@/test/renderApp";

afterEach(() => {
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

describe("App: frame, tab routes, status bar, and activity", () => {
  it("routes Files, Review, Statistics, and Instructions tabs with working Back and Forward", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();

    await screen.findByRole("button", { name: "View sunset.png" });
    expect(window.location.pathname).toBe("/");

    await user.click(screen.getByRole("tab", { name: "Statistics" }));
    expect(await screen.findByRole("region", { name: "Dataset statistics" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/statistics");
    expect(new URLSearchParams(window.location.search).get("path")).toBe(HOME_PATH);

    await user.click(screen.getByRole("tab", { name: "Instructions" }));
    expect(await screen.findByRole("region", { name: "Folder instructions" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/instructions");

    await user.click(screen.getByRole("tab", { name: /^Review/ }));
    expect(await screen.findByRole("region", { name: "Review queues" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/review");

    act(() => window.history.back());
    expect(await screen.findByRole("region", { name: "Folder instructions" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/instructions");

    act(() => window.history.back());
    expect(await screen.findByRole("region", { name: "Dataset statistics" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/statistics");

    act(() => window.history.back());
    expect(await screen.findByRole("button", { name: "View sunset.png" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/");

    act(() => window.history.forward());
    expect(await screen.findByRole("region", { name: "Dataset statistics" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/statistics");
  });

  it("opens directly on a tab URL such as /instructions?doc=caption_rules", async () => {
    window.history.replaceState(
      null,
      "",
      `/instructions?path=${encodeURIComponent(HOME_PATH)}&doc=caption_rules`,
    );
    installMockBackend();
    renderApp();

    const view = await screen.findByRole("region", { name: "Folder instructions" });
    expect(within(view).getByRole("tab", { name: "Caption rules" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(window.location.pathname).toBe("/instructions");
  });

  it("toggles the sidebar with Ctrl+B and shows the Show sidebar button while hidden", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();

    await screen.findByRole("button", { name: "View sunset.png" });
    expect(screen.getByRole("complementary", { name: "Folder navigation" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show sidebar" })).not.toBeInTheDocument();

    await user.keyboard("{Control>}b{/Control}");
    expect(
      screen.queryByRole("complementary", { name: "Folder navigation" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show sidebar" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Show sidebar" }));
    expect(screen.getByRole("complementary", { name: "Folder navigation" })).toBeInTheDocument();
  });

  it("shows live job progress and services in the status bar and opens Activity and Settings", async () => {
    const user = userEvent.setup();
    const running = job({
      id: "job-live",
      folder: HOME_PATH,
      folder_name: "Photos",
      status: "running",
      processed: 2,
      total: 10,
    });
    installMockBackend({ jobs: [running] });
    renderApp();

    await screen.findByRole("button", { name: "View sunset.png" });
    const status = screen.getByRole("contentinfo", { name: "Status" });
    expect(status).toHaveTextContent("3 files");
    expect(status).toHaveTextContent("33% captioned");

    // Clicking the live job pill opens Activity on Jobs.
    await user.click(await within(status).findByRole("button", { name: /Auto-caption/ }));
    const activity = await screen.findByRole("complementary", { name: "Activity" });
    expect(within(activity).getByRole("tab", { name: /^Jobs/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    // Hardware readout opens the popover and links to Settings > Performance.
    const hwButton = await within(status).findByRole("button", { name: "Hardware usage" });
    await user.click(hwButton);
    const popover = await screen.findByRole("group", { name: "Hardware usage" });
    await user.click(within(popover).getByRole("button", { name: "All details" }));
    const settings = await screen.findByRole("dialog", { name: "Settings" });
    expect(await within(settings).findByRole("tab", { name: "Performance" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("docks Activity when Inspector is closed, overlays it when Inspector is open, and switches tabs", async () => {
    const user = userEvent.setup();
    installMockBackend({
      notifications: [
        {
          id: "notif-1",
          message: "Auto-caption completed in Photos.",
          variant: "success",
          source: "job",
          job_id: "job-1",
          count: 1,
          created_at: new Date().toISOString(),
          read_at: null,
        },
      ],
    });
    renderApp();

    await screen.findByRole("button", { name: "View sunset.png" });
    await user.click(screen.getByRole("button", { name: /^Activity/ }));
    const activity = await screen.findByRole("complementary", { name: "Activity" });
    expect(activity).not.toHaveClass("activity-panel--overlay");

    // Opening the Inspector keeps Activity mounted and switches it to an overlay.
    await user.click(screen.getByRole("button", { name: "View sunset.png" }));
    expect(
      await screen.findByRole("complementary", { name: "Viewing sunset.png" }),
    ).toBeInTheDocument();
    expect(activity).toHaveClass("activity-panel--overlay");

    await user.click(within(activity).getByRole("tab", { name: /^Training/ }));
    expect(await within(activity).findByText("No training is running.")).toBeInTheDocument();

    await user.click(within(activity).getByRole("tab", { name: /^Notifications/ }));
    expect(
      await within(activity).findByText("Auto-caption completed in Photos."),
    ).toBeInTheDocument();
  });

  it("counts job results in the Activity badge, not what the user just did", async () => {
    const entry = { variant: "success" as const, count: 1, created_at: "2026-01-01T00:00:00Z" };
    installMockBackend({
      notifications: [
        { ...entry, id: "own", message: "Deleted sunset.png.", source: "client" },
        {
          ...entry,
          id: "own-error",
          message: "Could not copy the folder path.",
          source: "client",
          variant: "danger",
        },
        { ...entry, id: "job", message: "Auto-caption completed.", source: "job", job_id: "job-1" },
      ],
    });
    renderApp();

    expect(await screen.findByRole("button", { name: "Activity (1 new)" })).toBeInTheDocument();
  });

  it("keeps Ctrl+Z undo working after deleting a file with the new frame mounted", async () => {
    const user = userEvent.setup();
    installMockBackend({ recycleOnDelete: true });
    renderApp();

    await user.click(await screen.findByRole("button", { name: "View sunset.png" }));
    const inspector = await screen.findByRole("complementary", { name: "Viewing sunset.png" });
    await user.click(within(inspector).getByRole("button", { name: "Delete sunset.png" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Delete 1 file?" });
    await user.click(within(confirm).getByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "View sunset.png" })).not.toBeInTheDocument(),
    );

    // Close inspector so global Ctrl+Z runs the session undo stack.
    await user.click(
      within(screen.getByRole("complementary", { name: /^Viewing / })).getByRole("button", {
        name: "Close",
      }),
    );

    await user.keyboard("{Control>}z{/Control}");
    expect(await screen.findByRole("button", { name: "View sunset.png" })).toBeInTheDocument();
  });

  it("lists external training runs under the Activity Training tab", async () => {
    const user = userEvent.setup();
    const run = externalJob({ id: "train-1", name: "alpine_v2", step: 500, total_steps: 1000 });
    installMockBackend({ externalJobs: [run] });
    renderApp();

    await screen.findByRole("button", { name: "View sunset.png" });
    await user.click(screen.getByRole("button", { name: /^Activity/ }));
    const activity = await screen.findByRole("complementary", { name: "Activity" });
    await user.click(within(activity).getByRole("tab", { name: /^Training/ }));
    expect(await within(activity).findByText("alpine_v2")).toBeInTheDocument();
  });

  it("shows live ComfyUI step progress in the status bar for a single-item run", async () => {
    const running = job({
      id: "comfy-single",
      job_type: "comfy_run",
      generates: true,
      status: "running",
      total: 1,
      processed: 0,
      step: 8,
      steps: 20,
      seconds_per_step: 2,
      step_updated_at: "2026-01-01T12:00:00.000Z",
    });
    installMockBackend({ jobs: [running] });
    renderApp();

    const status = await screen.findByRole("contentinfo", { name: "Status" });
    expect(await within(status).findByText("Step 8 / 20")).toBeInTheDocument();
    const bar = status.querySelector(".status-bar__job-bar");
    expect(bar).toHaveStyle("--status-progress: 40%");
  });
});
