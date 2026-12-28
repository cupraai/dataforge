import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { HOME_PATH, homeFolder, job, mediaItem } from "@/test/fixtures";
import { installMockBackend } from "@/test/mockBackend";
import { renderApp } from "@/test/renderApp";
import type { Workflow } from "@/shared/types";

const prep: Workflow = {
  name: "Prep",
  steps: [
    {
      on_failed_files: "stop",
      job_type: "resize",
      settings: {
        megapixels: 1,
        multiple: 16,
        mode: "larger",
        frame_rate: null,
        reset_size: false,
      },
    },
    { on_failed_files: "stop", job_type: "strip_metadata", settings: {} },
  ],
};

const RUN_URL = `/api/workflows/run?path=${encodeURIComponent(HOME_PATH)}`;

async function waitForHomeFolder() {
  await screen.findByRole("button", { name: "View sunset.png" });
}

function runBodies(requestsTo: ReturnType<typeof installMockBackend>["requestsTo"]) {
  return requestsTo(RUN_URL, "POST").map(
    ([, init]) => JSON.parse(init?.body as string) as { name: string; paths: string[] | null },
  );
}

afterEach(() => {
  localStorage.clear();
});

describe("App: workflows", () => {
  it("runs a saved workflow from the toolbar after showing its steps", async () => {
    const user = userEvent.setup();
    const { requestsTo } = installMockBackend({ workflows: [prep] });
    renderApp();
    await waitForHomeFolder();

    await user.click(screen.getByRole("button", { name: "Workflows" }));
    const runPrep = await screen.findByRole("menuitem", { name: /^Prep/ });
    expect(runPrep).toHaveTextContent("Resize, Strip metadata");
    expect(screen.getAllByRole("menuitem")).toHaveLength(2);
    await user.click(runPrep);

    const dialog = await screen.findByRole("dialog", { name: "Prep" });
    const steps = within(within(dialog).getByRole("list", { name: "Steps" })).getAllByRole(
      "listitem",
    );
    // Nothing is filtered, so the files in view are the folder.
    expect(within(dialog).getByText(/on the whole folder/)).toBeInTheDocument();
    // Each step says how many of the files it takes.
    expect(steps.map((step) => step.textContent)).toEqual([
      "Resize1 MP · multiple of 16 · only larger3 files",
      "Strip metadataNo settings3 files",
    ]);
    await user.click(within(dialog).getByRole("button", { name: "Run on 3 files" }));

    // Like any job, the run takes the files in view, fixed now.
    await waitFor(() => expect(runBodies(requestsTo)).toHaveLength(1));
    expect(runBodies(requestsTo)[0].name).toBe("Prep");
    expect(runBodies(requestsTo)[0].paths).toContain(`${HOME_PATH}\\sunset.png`);
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Prep" })).not.toBeInTheDocument();
    });
  });

  it("counts an edited file's resize from its original", async () => {
    const user = userEvent.setup();
    const path = `${HOME_PATH}\\sunset.png`;
    const edited = {
      ...homeFolder,
      items: [
        mediaItem("sunset.png", HOME_PATH, {
          file: { width: 960, height: 544 },
          edit: { has_backup: true },
        }),
      ],
    };
    installMockBackend({
      workflows: [prep],
      folderByPath: { undefined: edited, [HOME_PATH]: edited },
      resizeSources: { [path]: { width: 3840, height: 2160, fit: null, scale: 0.25 } },
    });
    renderApp();
    await screen.findByRole("button", { name: "View sunset.png" });

    await user.click(screen.getByRole("button", { name: "Workflows" }));
    await user.click(await screen.findByRole("menuitem", { name: /^Prep/ }));
    const dialog = await screen.findByRole("dialog", { name: "Prep" });

    const [resize] = within(within(dialog).getByRole("list", { name: "Steps" })).getAllByRole(
      "listitem",
    );
    await waitFor(() => expect(resize).toHaveTextContent(/1 file$/));
  });

  it("names the thinking the loaded model will use before a run", async () => {
    const user = userEvent.setup();
    const settings = {
      thinking: "max" as const,
      preserve_thinking: true,
      caption_audio: false,
      caption_format: "text" as const,
    };
    installMockBackend({
      workflows: [
        {
          name: "Captions",
          steps: [{ on_failed_files: "stop", job_type: "auto_caption", settings }],
        },
      ],
      thinkingChoices: ["off", "on"],
    });
    renderApp();
    await waitForHomeFolder();

    await user.click(screen.getByRole("button", { name: "Workflows" }));
    await user.click(await screen.findByRole("menuitem", { name: /^Captions/ }));
    const dialog = await screen.findByRole("dialog", { name: "Captions" });
    expect(await within(dialog).findByText("Thinking on")).toBeInTheDocument();
  });

  it("runs on the selection fixed when the run was asked for", async () => {
    const user = userEvent.setup();
    const { requestsTo } = installMockBackend({ workflows: [prep] });
    renderApp();
    await waitForHomeFolder();

    fireEvent.click(screen.getByRole("button", { name: "View sunset.png" }), { ctrlKey: true });
    await screen.findByRole("button", { name: "Clear selection" });
    await user.click(screen.getByRole("button", { name: "Workflows" }));
    await user.click(await screen.findByRole("menuitem", { name: /^Prep/ }));
    const dialog = await screen.findByRole("dialog", { name: "Prep" });
    // The scope is said once, in the run dialog, not in the menu.
    expect(within(dialog).getByText(/selected files/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Run on 1 file" }));

    await waitFor(() => expect(runBodies(requestsTo)).toHaveLength(1));
    expect(runBodies(requestsTo)[0].paths).toEqual([`${HOME_PATH}\\sunset.png`]);
  });

  it("offers each workflow in Quick actions", async () => {
    const user = userEvent.setup();
    installMockBackend({ workflows: [prep] });
    renderApp();
    await waitForHomeFolder();

    await user.keyboard("{Control>}p{/Control}");
    const palette = await screen.findByRole("dialog", { name: "Quick actions" });
    await user.type(within(palette).getByRole("combobox"), "Run workflow");
    await user.click(await within(palette).findByRole("option", { name: /Run workflow: Prep/ }));

    expect(await screen.findByRole("dialog", { name: "Prep" })).toBeInTheDocument();
  });

  it("opens the editor from Quick actions on the first workflow", async () => {
    const user = userEvent.setup();
    installMockBackend({ workflows: [prep] });
    renderApp();
    await waitForHomeFolder();

    await user.keyboard("{Control>}p{/Control}");
    const palette = await screen.findByRole("dialog", { name: "Quick actions" });
    await user.type(within(palette).getByRole("combobox"), "Manage workflows");
    await user.click(await within(palette).findByRole("option", { name: /^Manage workflows/ }));

    const editor = await screen.findByRole("dialog", { name: "Workflows" });
    expect(within(editor).getByLabelText("Name")).toHaveValue("Prep");
  });

  it("opens the editor from the menu on a new workflow", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();
    await waitForHomeFolder();

    await user.click(screen.getByRole("button", { name: "Workflows" }));
    await user.click(await screen.findByRole("menuitem", { name: "Manage workflows..." }));

    const editor = await screen.findByRole("dialog", { name: "Workflows" });
    expect(within(editor).getByLabelText("Name")).toHaveValue("");
  });

  it("closes the editor and opens Run workflow when Run... is clicked", async () => {
    const user = userEvent.setup();
    installMockBackend({ workflows: [prep] });
    renderApp();
    await waitForHomeFolder();

    await user.click(screen.getByRole("button", { name: "Workflows" }));
    await user.click(await screen.findByRole("menuitem", { name: "Manage workflows..." }));

    const editor = await screen.findByRole("dialog", { name: "Workflows" });
    await user.click(within(editor).getByRole("button", { name: "Run..." }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Workflows" })).not.toBeInTheDocument();
    });
    const dialog = await screen.findByRole("dialog", { name: "Prep" });
    const steps = within(within(dialog).getByRole("list", { name: "Steps" })).getAllByRole(
      "listitem",
    );
    expect(steps).toHaveLength(2);
  });

  it("asks the server for the steps only it can count", async () => {
    const user = userEvent.setup();
    const { requestsTo } = installMockBackend({
      workflows: [
        {
          name: "Tidy",
          steps: [
            {
              on_failed_files: "stop",
              job_type: "replace_captions",
              settings: {
                mode: "replace",
                search: "nowhere to be found",
                replacement: "",
                use_regex: false,
                case_sensitive: false,
                backup: false,
              },
            },
          ],
        },
      ],
    });
    renderApp();
    await waitForHomeFolder();

    await user.click(screen.getByRole("button", { name: "Workflows" }));
    await user.click(await screen.findByRole("menuitem", { name: /^Tidy/ }));

    const dialog = await screen.findByRole("dialog", { name: "Tidy" });
    expect(await within(dialog).findByText("0 files")).toBeInTheDocument();
    expect(
      requestsTo(
        `/api/operations/replace_captions/plan?path=${encodeURIComponent(HOME_PATH)}`,
        "POST",
      ),
    ).toHaveLength(1);
  });

  it("resumes a run from the step that stopped it", async () => {
    const user = userEvent.setup();
    const run = { id: "run-1", name: "Prep", steps: 2, on_failed_files: "stop" as const };
    const stopped = job({
      id: "job-stopped",
      job_type: "strip_metadata",
      status: "failed",
      effective_status: "failed",
      settings: {},
      started_at: "2026-01-01T00:00:00Z",
      finished_at: "2026-01-01T00:01:00Z",
      workflow_run: { ...run, step: 1 },
    });
    const skipped = job({
      id: "job-skipped",
      job_type: "backup_captions",
      status: "cancelled",
      effective_status: "cancelled",
      settings: {},
      workflow_run: { ...run, step: 2 },
    });
    const { requestsTo } = installMockBackend({ workflows: [prep], jobs: [skipped, stopped] });
    renderApp();
    await waitForHomeFolder();

    await user.click(screen.getByRole("button", { name: /^Activity/ }));
    const card = await screen.findByRole("article", { name: "Strip metadata job for Photos" });
    await user.click(within(card).getByRole("button", { name: "Resume from step 1" }));

    await waitFor(() => {
      expect(requestsTo("/api/jobs/job-stopped/resume-workflow", "POST")).toHaveLength(1);
    });
    // The run went on, so the stopped card stops offering it.
    await waitFor(() => {
      expect(within(card).queryByRole("button", { name: "Resume from step 1" })).toBeNull();
    });
  });
});
