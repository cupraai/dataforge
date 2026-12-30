import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vite-plus/test";
import { EMPTY_PATH, HOME_PATH, VACATION_PATH, homeFolder, job, mediaItem } from "@/test/fixtures";
import { readRecentFolderPaths, touchRecentFolder } from "@/entities/folder/folderPreferences";
import { installFakeEventSource } from "@/test/fakeEventSource";
import { installMockBackend } from "@/test/mockBackend";
import { renderApp } from "@/test/renderApp";

/** jsdom has no layout; a writable `scrollTop` makes what the app writes observable. */
function stubMainScroll(scrollTop = 0): HTMLElement {
  const element = document.querySelector("main.main") as HTMLElement;
  Object.defineProperty(element, "scrollTop", {
    value: scrollTop,
    writable: true,
    configurable: true,
  });
  return element;
}

describe("App: folder navigation", () => {
  it("recovers on its own when a missing folder comes back", async () => {
    const { removeFolder } = installMockBackend();
    renderApp();
    await screen.findByRole("button", { name: /Vacation/ });

    const restore = removeFolder(HOME_PATH);
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Folder not found");
    });

    // A drive reconnected or the folder was recreated; the next check must still run.
    restore();
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));

    await waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Vacation/ })).toBeInTheDocument();
    });
  });

  it("drops a selected file from the selection when it is renamed in the background", async () => {
    const user = userEvent.setup();
    const { renameItem } = installMockBackend();
    renderApp();

    await user.click(await screen.findByRole("checkbox", { name: "Select sunset.png" }));
    await user.click(screen.getByRole("checkbox", { name: "Select beach.jpg" }));
    expect(screen.getByRole("toolbar", { name: "Selection" })).toHaveTextContent("2selected");

    renameItem(HOME_PATH, "sunset.png", "sunrise.png");
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Select sunrise.png" })).toBeInTheDocument();
    });

    expect(screen.getByRole("toolbar", { name: "Selection" })).toHaveTextContent("1selected");
    expect(screen.getByRole("button", { name: "Deselect beach.jpg" })).toBeInTheDocument();
  });

  it("shows an initial loading state before the home folder renders", async () => {
    installMockBackend({ folderDelayMs: 50 });
    renderApp();

    expect(screen.getByRole("status")).toHaveTextContent(/loading/i);

    await waitFor(() => {
      expect(screen.getByRole("navigation", { name: "Folder path" })).toBeInTheDocument();
    });
  });

  it("renders subfolders, media, tabs, and status bar stats for the home folder", async () => {
    installMockBackend();
    renderApp();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Vacation/ })).toBeInTheDocument();
    });

    expect(screen.getByRole("button", { name: "Run job" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Instructions" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "View sunset.png" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "View beach.jpg" })).toBeInTheDocument();

    const status = screen.getByRole("contentinfo", { name: "Status" });
    expect(status).toHaveTextContent("3 files");
    expect(status).toHaveTextContent("33% captioned");
    expect(screen.queryByRole("button", { name: "Rename folder" })).not.toBeInTheDocument();
  });

  it("navigates into a subfolder when a folder card is opened", async () => {
    const user = userEvent.setup();
    const { fetchMock } = installMockBackend();
    renderApp();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Vacation/ })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: /Vacation/ }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "View lake.png" })).toBeInTheDocument();
    });

    expect(screen.getByRole("tab", { name: "Instructions" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "View sunset.png" })).not.toBeInTheDocument();

    const folderCalls = fetchMock.mock.calls.filter(([input]) => {
      const requestUrl =
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      return new URL(requestUrl, "http://localhost").pathname === "/api/folders/contents";
    });
    expect(
      folderCalls.some(([input]) => {
        const requestUrl =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        return new URL(requestUrl, "http://localhost").searchParams.get("path") === VACATION_PATH;
      }),
    ).toBe(true);
  });

  it("fills in subfolder counts after the folder cards have rendered", async () => {
    installMockBackend();
    renderApp();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Vacation/ })).toBeInTheDocument();
    });

    await waitFor(() => {
      const card = screen.getByRole("button", { name: /Vacation/ });
      expect(card.textContent).toContain("1 file");
    });
  });

  it("keeps folder navigation visible when a folder cannot be opened", async () => {
    const user = userEvent.setup();
    const missingPath = `${HOME_PATH}\\Missing`;
    installMockBackend();
    touchRecentFolder(missingPath);
    renderApp();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Vacation/ })).toBeInTheDocument();
    });

    const recent = screen.getByRole("region", { name: "Recent folders" });
    await user.click(within(recent).getByRole("button", { name: "Missing" }));

    await waitFor(() => {
      expect(screen.getAllByRole("alert")).toHaveLength(1);
      expect(screen.getByRole("alert")).toHaveTextContent("Folder not found");
      expect(screen.getByRole("navigation", { name: "Folder path" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Photos" })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Photos" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Vacation/ })).toBeInTheDocument();
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("loads a folder from the URL path on startup", async () => {
    window.history.replaceState(null, "", `/?path=${encodeURIComponent(EMPTY_PATH)}`);
    installMockBackend();
    renderApp();

    await waitFor(() => {
      expect(screen.getByText("Empty folder")).toBeInTheDocument();
    });

    expect(screen.queryByRole("region", { name: "System prompt" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Vacation/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Photos" })).toBeInTheDocument();
  });

  it("returns each history entry to the offset it was left at", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Vacation/ })).toBeInTheDocument();
    });

    const main = stubMainScroll(900);
    await user.click(screen.getByRole("button", { name: /Vacation/ }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "View lake.png" })).toBeInTheDocument();
    });
    expect(main.scrollTop).toBe(0);

    main.scrollTop = 300;
    window.history.back();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "View sunset.png" })).toBeInTheDocument();
      expect(main.scrollTop).toBe(900);
    });

    window.history.forward();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "View lake.png" })).toBeInTheDocument();
      expect(main.scrollTop).toBe(300);
    });
  });

  it("deletes an empty folder from its empty state and lands on the parent", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", `/?path=${encodeURIComponent(EMPTY_PATH)}`);
    installMockBackend();
    renderApp();

    await user.click(await screen.findByRole("button", { name: "Delete folder" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Delete this folder?" });
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    await screen.findByRole("button", { name: "View sunset.png" });
    expect(new URLSearchParams(window.location.search).get("path")).toBe(HOME_PATH);
    expect(screen.getByRole("button", { name: /Vacation/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Empty/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete folder" })).not.toBeInTheDocument();
  });

  it("renames an empty folder from its empty state and opens it under the new name", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", `/?path=${encodeURIComponent(EMPTY_PATH)}`);
    installMockBackend();
    touchRecentFolder(EMPTY_PATH);
    renderApp();

    await user.click(await screen.findByRole("button", { name: "Rename folder" }));
    const dialog = await screen.findByRole("dialog", { name: "Rename folder" });
    const input = within(dialog).getByLabelText("Name");
    expect(input).toHaveValue("Empty");
    await user.clear(input);
    await user.type(input, "Archive");
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));

    const renamedPath = `${HOME_PATH}\\Archive`;
    await waitFor(() => {
      expect(new URLSearchParams(window.location.search).get("path")).toBe(renamedPath);
    });
    expect(screen.queryByRole("dialog", { name: "Rename folder" })).not.toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Rename folder" })).toBeInTheDocument();
    expect(readRecentFolderPaths()).not.toContain(EMPTY_PATH);
    expect(readRecentFolderPaths()).toContain(renamedPath);
  });

  it("keeps the rename dialog open with the reason when the folder name is taken", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", `/?path=${encodeURIComponent(EMPTY_PATH)}`);
    installMockBackend();
    renderApp();

    await user.click(await screen.findByRole("button", { name: "Rename folder" }));
    const dialog = await screen.findByRole("dialog", { name: "Rename folder" });
    const input = within(dialog).getByLabelText("Name");
    await user.clear(input);
    await user.type(input, "vacation");
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Folder already exists");
    expect(new URLSearchParams(window.location.search).get("path")).toBe(EMPTY_PATH);
  });

  it("navigates via ancestor breadcrumbs without a child-folder separator menu", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", `/?path=${encodeURIComponent(VACATION_PATH)}`);
    installMockBackend();
    renderApp();

    await screen.findByRole("button", { name: "View lake.png" });
    const nav = screen.getByRole("navigation", { name: "Folder path" });
    expect(within(nav).queryByRole("button", { name: /^Subfolders of / })).not.toBeInTheDocument();

    await user.click(within(nav).getByRole("button", { name: "Photos" }));
    expect(await screen.findByRole("button", { name: "View sunset.png" })).toBeInTheDocument();
  });

  it("gates shell controls, hides toolbar, and keeps missing folder out of Sidebar Recent", async () => {
    const user = userEvent.setup();
    const missingPath = `${HOME_PATH}\\NoSuchFolder`;
    window.history.replaceState(null, "", `/?path=${encodeURIComponent(missingPath)}`);
    installMockBackend();
    renderApp();

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Folder not found");
    });

    // Sidebar Recent must not inject the missing folder or claim 0 files for it.
    const recent = screen.getByRole("region", { name: "Recent folders" });
    expect(within(recent).queryByRole("button", { name: "NoSuchFolder" })).not.toBeInTheDocument();

    // StatusBar must show unavailable status instead of "0 files" / "Empty folder".
    const status = screen.getByRole("contentinfo", { name: "Status" });
    expect(status).toHaveTextContent("Folder unavailable");
    expect(status).not.toHaveTextContent("Empty folder");
    expect(status).not.toHaveTextContent("0 files");

    // TopBar disables folder-scoped workspace tabs and both Run job / Workflows buttons.
    expect(screen.getByRole("tab", { name: /^Files/ })).not.toBeDisabled();
    expect(screen.getByRole("tab", { name: /^Review/ })).toBeDisabled();
    expect(screen.getByRole("tab", { name: /^Statistics/ })).toBeDisabled();
    expect(screen.getByRole("tab", { name: /^Instructions/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^Run job/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Workflows" })).toBeDisabled();

    // Gallery toolbar must not render active filter/search controls for a missing folder.
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();

    // Ancestor breadcrumb still recovers cleanly to an existing parent folder.
    const nav = screen.getByRole("navigation", { name: "Folder path" });
    await user.click(within(nav).getByRole("button", { name: "Photos" }));
    expect(await screen.findByRole("button", { name: "View sunset.png" })).toBeInTheDocument();
  });

  it("does not claim 0 files for a previously recent folder that went missing", async () => {
    const missingPath = `${HOME_PATH}\\Vanished`;
    touchRecentFolder(missingPath);
    window.history.replaceState(null, "", `/?path=${encodeURIComponent(missingPath)}`);
    installMockBackend();
    renderApp();

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Folder not found");
    });

    const recent = screen.getByRole("region", { name: "Recent folders" });
    const vanishedBtn = within(recent).getByRole("button", { name: "Vanished" });
    expect(vanishedBtn.querySelector(".workspace-sidebar__count")).toBeNull();
  });

  it("includes orphaned staged candidates in TopBar Review badge and Candidates count immediately", async () => {
    const user = userEvent.setup();
    const items = [
      mediaItem("issue.png", HOME_PATH, {
        review: { has_issue_file: true, issue_fixes: ["Fix wording."] },
      }),
      mediaItem("paired.png", HOME_PATH, {
        candidate: { has_candidate: true, name: "paired.png" },
      }),
    ];
    const folderWithOrphan = {
      ...homeFolder,
      items,
      item_count: items.length,
      orphaned_candidate_count: 1,
    };
    installMockBackend({
      folderByPath: {
        undefined: folderWithOrphan,
        [HOME_PATH]: folderWithOrphan,
      },
    });
    renderApp();

    // Review tab badge immediately shows 3 (1 issue + 1 paired candidate + 1 orphan).
    const reviewTab = await screen.findByRole("tab", { name: /^Review/ });
    await waitFor(() => {
      expect(reviewTab).toHaveTextContent("Review 3");
    });

    // Opening Review lands on Issues first, yet Candidates count already shows 2 before clicking it.
    await user.click(reviewTab);
    const queues = await screen.findByRole("region", { name: "Review queues" });
    const candidatesTab = within(queues).getByRole("tab", { name: /^Candidates/ });
    expect(candidatesTab).toHaveTextContent("2");
  });

  it.each([
    ["/review", "Review"],
    ["/review/", "Review"],
    ["/statistics", "Statistics"],
    ["/statistics/", "Statistics"],
    ["/instructions", "Instructions"],
    ["/instructions/", "Instructions"],
  ] as const)(
    "loads %s directly without flashing the gallery before the folder responds",
    async (pathname, tabName) => {
      window.history.replaceState(
        null,
        "",
        `${pathname}?${new URLSearchParams({ path: HOME_PATH })}`,
      );
      installMockBackend({ folderDelayMs: 50 });
      renderApp();

      // While the folder request is still pending, the Files gallery must never mount.
      expect(document.querySelector(".files")).toBeNull();
      expect(screen.queryByRole("region", { name: "Media" })).toBeNull();

      const tab = await screen.findByRole("tab", { name: new RegExp(`^${tabName}`) });
      await waitFor(() => expect(tab).toHaveAttribute("aria-selected", "true"));
      expect(document.querySelector(".files")).toBeNull();
    },
  );

  it("pauses background refreshes while a job runs on the current folder and refreshes once it finishes", async () => {
    const user = userEvent.setup();
    const running = job({
      id: "job-active",
      folder: HOME_PATH,
      folder_name: "Photos",
      status: "running",
      processed: 1,
      total: 3,
      revision: 1,
    });
    const stream = installFakeEventSource();
    const backend = installMockBackend({ jobs: [running] });
    const countChangesCalls = () =>
      backend.fetchMock.mock.calls.filter(([input]) => {
        const requestUrl =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        return new URL(requestUrl, "http://localhost").pathname === "/api/folders/changes";
      }).length;
    renderApp();

    await screen.findByRole("button", { name: "View sunset.png" });
    await waitFor(() =>
      expect(screen.getByRole("contentinfo", { name: "Status" })).toHaveTextContent("1 / 3"),
    );

    // Settle stream open resync, then mutate disk state mid-job.
    act(() => stream.open());
    await waitFor(() => expect(countChangesCalls()).toBeGreaterThan(0));
    const changesBefore = countChangesCalls();

    backend.renameItem(HOME_PATH, "sunset.png", "sunrise.png");
    act(() => stream.push({ type: "folder", path: HOME_PATH, revision: 999 }));
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    await new Promise((resolve) => window.setTimeout(resolve, 40));

    expect(countChangesCalls()).toBe(changesBefore);
    expect(screen.queryByRole("status", { name: "Refreshing folder" })).toBeNull();
    expect(screen.getByRole("button", { name: "View sunset.png" })).toBeInTheDocument();

    // Manual refresh still works on demand while the job is running.
    await user.keyboard("{Control>}p{/Control}");
    const palette = await screen.findByRole("dialog", { name: "Quick actions" });
    await user.click(within(palette).getByRole("option", { name: /Refresh folder/ }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "View sunrise.png" })).toBeInTheDocument();
    });
    const changesAfterManual = countChangesCalls();
    expect(changesAfterManual).toBe(changesBefore + 1);

    // Further disk writes stay paused until the job finishes.
    backend.renameItem(HOME_PATH, "beach.jpg", "coast.jpg");
    act(() => stream.push({ type: "folder", path: HOME_PATH, revision: 1000 }));
    await new Promise((resolve) => window.setTimeout(resolve, 40));
    expect(countChangesCalls()).toBe(changesAfterManual);

    // Completing the job triggers a single refresh that picks up the remaining folder changes.
    const completed = {
      ...running,
      status: "completed" as const,
      effective_status: "completed" as const,
      processed: 3,
      finished_at: "2026-01-01T00:01:00Z",
      revision: 2,
    };
    act(() =>
      stream.push({
        type: "run_progress",
        kind: "job",
        id: completed.id,
        operation: completed.job_type,
        revision: completed.revision,
        status: completed.status,
        folder: completed.folder,
        progress: 1,
        error: null,
        job: completed,
      }),
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "View coast.jpg" })).toBeInTheDocument();
    });
    expect(countChangesCalls()).toBe(changesAfterManual + 1);
  });
});
