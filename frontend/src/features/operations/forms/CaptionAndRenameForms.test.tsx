import { renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import { useJobsActions } from "@/entities/operation/jobsActions";
import { JobSheet, type JobSheetProps } from "@/features/operations/sheet/JobSheet";
import { useStepCounts } from "@/features/operations/workflows/useStepCounts";
import { WorkflowRunDialog } from "@/features/operations/workflows/WorkflowRunDialog";
import { ServerEventsProvider } from "@/shared/events/ServerEventsProvider";
import { NotificationsProvider } from "@/shared/notifications/NotificationsProvider";
import { HOME_PATH, homeFolder } from "@/test/fixtures";
import { installMockBackend, MOCK_CAPTION_RULES_TEMPLATE } from "@/test/mockBackend";
import { queryWrapper, renderWithQueryClient } from "@/test/queryClient";
import type { OperationId, Workflow } from "@/shared/types";

const FOLDER = HOME_PATH;
const ITEMS = homeFolder.items;
const SUNSET = ITEMS[0];

function renderNativeSheet(initialJob: OperationId, overrides: Partial<JobSheetProps> = {}) {
  const onClose = vi.fn<() => void>();
  function StartHarness() {
    const { startJob } = useJobsActions();
    return (
      <JobSheet
        folderPath={FOLDER}
        folderLabel="Photos"
        folderItems={ITEMS}
        viewItems={ITEMS}
        selectedItems={[]}
        initialJob={initialJob}
        settings={emptyAutomationSettings(FOLDER)}
        syspromptApplies
        hasCaptionBackup
        startingJobType={null}
        estimate={() => null}
        onStartJob={async (jobType, body, paths) => {
          const started = await startJob(jobType, FOLDER, body, paths);
          return Boolean(started);
        }}
        onClose={onClose}
        {...overrides}
      />
    );
  }
  const view = renderWithQueryClient(
    <ServerEventsProvider>
      <NotificationsProvider>
        <StartHarness />
      </NotificationsProvider>
    </ServerEventsProvider>,
  );
  return { ...view, onClose };
}

describe("ported native caption and rename forms", () => {
  it("plans batch_rename on the server, blocks negative start_number locally, and starts generically", async () => {
    const user = userEvent.setup();
    const { requestsTo } = installMockBackend();
    const planUrl = `/api/operations/batch_rename/plan?path=${encodeURIComponent(FOLDER)}`;
    const startUrl = `/api/operations/batch_rename/start?path=${encodeURIComponent(FOLDER)}`;

    // Out-of-range start_number is refused locally before sending a 422 payload to /plan.
    const invalid = renderNativeSheet("batch_rename", {
      initialSettings: { stem: "alpine", start_number: -1 },
    });
    expect(screen.getByText("Start number must be 0 or higher.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run on 0 files" })).toBeDisabled();
    expect(requestsTo(planUrl, "POST")).toHaveLength(0);
    invalid.unmount();

    // Empty stem still plans on the server so the count and preview stay live while Run stays off.
    renderNativeSheet("batch_rename");
    const dialog = screen.getByRole("dialog", { name: "Rename" });
    expect(within(dialog).getByText("Enter a name stem.")).toBeInTheDocument();
    const runBtn = await within(dialog).findByRole("button", { name: "Run on 3 files" });
    expect(runBtn).toBeDisabled();

    await user.type(within(dialog).getByLabelText("Name stem"), "alpine");
    expect(within(dialog).getAllByText("alpine_001.jpg")).toHaveLength(2);
    await waitFor(() => expect(runBtn).toBeEnabled());

    await user.click(runBtn);
    await waitFor(() => expect(requestsTo(startUrl, "POST")).toHaveLength(1));
    const [[, init]] = requestsTo(startUrl, "POST");
    expect(JSON.parse(String(init?.body))).toEqual({
      settings: { stem: "alpine", start_number: 1 },
    });
  });

  it("plans auto_caption via /plan, refreshes on format switch, and reports missing sysprompt", async () => {
    const user = userEvent.setup();
    const withoutSysprompt = { ...homeFolder, has_sysprompt: false, sysprompt_applies: false };
    const missingBackend = installMockBackend({
      folderByPath: { undefined: withoutSysprompt, [FOLDER]: withoutSysprompt },
    });
    const missing = renderNativeSheet("auto_caption", { syspromptApplies: false });
    const missingDialog = screen.getByRole("dialog", { name: "Auto-caption" });
    expect(
      await within(missingDialog).findByText("Add a system prompt in Instructions first."),
    ).toBeInTheDocument();
    expect(within(missingDialog).getByRole("button", { name: /^Run on/ })).toBeDisabled();
    expect(
      missingBackend.requestsTo(
        `/api/operations/auto_caption/plan?path=${encodeURIComponent(FOLDER)}`,
        "POST",
      ).length,
    ).toBeGreaterThanOrEqual(1);
    missing.unmount();

    const { requestsTo } = installMockBackend();
    const planUrl = `/api/operations/auto_caption/plan?path=${encodeURIComponent(FOLDER)}`;
    const startUrl = `/api/operations/auto_caption/start?path=${encodeURIComponent(FOLDER)}`;

    renderNativeSheet("auto_caption");
    const dialog = screen.getByRole("dialog", { name: "Auto-caption" });
    expect(await within(dialog).findByRole("button", { name: "Run on 3 files" })).toBeEnabled();
    expect(within(dialog).getByRole("radiogroup", { name: "Thinking" })).toBeInTheDocument();
    expect(within(dialog).queryByText(/^Preserve thinking/)).not.toBeInTheDocument();
    expect(within(dialog).getByText(/Drafts are used/)).toBeInTheDocument();

    // Switching to Ideogram 4 JSON disables Caption audio and requests a fresh server plan.
    await user.click(within(dialog).getByRole("radio", { name: "Ideogram 4 JSON" }));
    expect(within(dialog).getByRole("checkbox", { name: /^Caption audio/ })).toBeDisabled();
    expect(await within(dialog).findByRole("button", { name: "Run on 2 files" })).toBeEnabled();
    expect(requestsTo(planUrl, "POST").length).toBeGreaterThanOrEqual(2);

    await user.click(within(dialog).getByRole("button", { name: "Run on 2 files" }));
    await waitFor(() => expect(requestsTo(startUrl, "POST")).toHaveLength(1));
  });

  it("plans set_captions and starts through /api/operations/set_captions/start", async () => {
    const user = userEvent.setup();
    const { requestsTo } = installMockBackend();
    const startUrl = `/api/operations/set_captions/start?path=${encodeURIComponent(FOLDER)}`;

    renderNativeSheet("set_captions");
    const dialog = screen.getByRole("dialog", { name: "Set captions" });
    expect(within(dialog).getByText("Enter the caption text.")).toBeInTheDocument();
    expect(await within(dialog).findByRole("button", { name: "Run on 2 files" })).toBeDisabled();

    await user.click(within(dialog).getByRole("checkbox", { name: /Overwrite existing captions/ }));
    const clearBtn = await within(dialog).findByRole("button", { name: "Clear 1 caption" });
    expect(clearBtn).toBeEnabled();

    await user.click(clearBtn);
    await waitFor(() => expect(requestsTo(startUrl, "POST")).toHaveLength(1));
  });

  it("runs replace_captions /plan and preview /sample and surfaces regex errors on Search for", async () => {
    const user = userEvent.setup();
    const { requestsTo } = installMockBackend();
    const sampleUrl = `/api/operations/replace_captions/sample?path=${encodeURIComponent(FOLDER)}`;
    const startUrl = `/api/operations/replace_captions/start?path=${encodeURIComponent(FOLDER)}`;

    renderNativeSheet("replace_captions");
    const dialog = screen.getByRole("dialog", { name: "Find & replace" });
    await user.type(within(dialog).getByLabelText("Search for"), "lake");
    await user.type(within(dialog).getByLabelText("Replace with"), "fjord");

    expect(await within(dialog).findByRole("button", { name: "Run on 1 file" })).toBeEnabled();
    expect(await within(dialog).findByText("sunset.png")).toBeInTheDocument();
    expect(requestsTo(sampleUrl, "POST").length).toBeGreaterThanOrEqual(1);

    // Enabling regex and typing a broken pattern disables Run immediately (before debounce)
    // and then surfaces the server plan error on both Search for and footer.
    await user.click(within(dialog).getByRole("checkbox", { name: "Regular expression" }));
    await user.type(within(dialog).getByLabelText("Search for"), "[[");
    expect(within(dialog).getByRole("button", { name: /^Run on/ })).toBeDisabled();

    await waitFor(() => {
      expect(within(dialog).getAllByText(/Invalid regular expression/i).length).toBeGreaterThan(0);
    });
    expect(within(dialog).getByRole("button", { name: "Run on 0 files" })).toBeDisabled();

    // Fixing the pattern re-enables submission and starts via the generic endpoint.
    await user.clear(within(dialog).getByLabelText("Search for"));
    await user.type(within(dialog).getByLabelText("Search for"), "lake");
    const runBtn = await within(dialog).findByRole("button", { name: "Run on 1 file" });
    await waitFor(() => expect(runBtn).toBeEnabled());
    await user.click(runBtn);
    await waitFor(() => expect(requestsTo(startUrl, "POST")).toHaveLength(1));
  });

  it("runs edit_captions /sample only on Dry run click and starts generically", async () => {
    const user = userEvent.setup();
    const { requestsTo } = installMockBackend({
      editSamples: [
        {
          name: SUNSET.file.name,
          before: "Golden hour over the lake",
          after: "Warm sunset glowing across the calm lake",
          error: null,
        },
      ],
    });
    const sampleUrl = `/api/operations/edit_captions/sample?path=${encodeURIComponent(FOLDER)}`;
    const startUrl = `/api/operations/edit_captions/start?path=${encodeURIComponent(FOLDER)}`;

    renderNativeSheet("edit_captions");
    const dialog = screen.getByRole("dialog", { name: "Edit captions" });
    expect(within(dialog).getByRole("checkbox", { name: "Send media" })).not.toBeChecked();
    expect(within(dialog).getByRole("checkbox", { name: "Back up captions first" })).toBeChecked();
    expect(within(dialog).getByText("Enter an instruction.")).toBeInTheDocument();
    expect(await within(dialog).findByRole("button", { name: "Run on 1 file" })).toBeDisabled();
    // Manual sample mode must never invoke /sample automatically.
    expect(requestsTo(sampleUrl, "POST")).toHaveLength(0);

    await user.type(within(dialog).getByLabelText("Instruction"), "Make it vivid");
    const dryRunBtn = within(dialog).getByRole("button", { name: "Dry run" });
    await waitFor(() => expect(dryRunBtn).toBeEnabled());
    await user.click(dryRunBtn);

    expect(await within(dialog).findByText(SUNSET.file.name)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Dry run again" })).toBeInTheDocument();
    expect(requestsTo(sampleUrl, "POST")).toHaveLength(1);

    await user.click(within(dialog).getByRole("button", { name: "Run on 1 file" }));
    await waitFor(() => expect(requestsTo(startUrl, "POST")).toHaveLength(1));
  });

  it("plans verify_captions with vision status and starts generically when online", async () => {
    const user = userEvent.setup();
    installMockBackend({ visionUnreachable: true });
    const offline = renderNativeSheet("verify_captions");
    const offlineDialog = screen.getByRole("dialog", { name: "Verify captions" });
    await waitFor(() => {
      const footer = offlineDialog.querySelector("footer");
      expect(footer).toHaveTextContent("Vision server is not reachable.");
    });
    expect(within(offlineDialog).getByRole("button", { name: "Run on 1 file" })).toBeDisabled();
    offline.unmount();

    const { requestsTo } = installMockBackend();
    const startUrl = `/api/operations/verify_captions/start?path=${encodeURIComponent(FOLDER)}`;
    renderNativeSheet("verify_captions");
    const dialog = screen.getByRole("dialog", { name: "Verify captions" });
    const runBtn = await within(dialog).findByRole("button", { name: "Run on 1 file" });
    expect(runBtn).toBeEnabled();
    await user.click(runBtn);
    await waitFor(() => expect(requestsTo(startUrl, "POST")).toHaveLength(1));
  });

  it("refreshes a vision operation /plan once vision-llm settles from checking to ready", async () => {
    let resolveVision!: (response: Response) => void;
    let visionSettled = false;
    let planCalls = 0;
    const { fetchMock } = installMockBackend();
    const baseFetch = fetchMock.getMockImplementation();

    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input, init) => {
        const rawUrl =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        const url = new URL(rawUrl, "http://localhost");
        if (url.pathname === "/api/system/vision-llm") {
          return new Promise<Response>((resolve) => {
            resolveVision = (response) => {
              visionSettled = true;
              resolve(response);
            };
          });
        }
        if (url.pathname === "/api/operations/verify_captions/plan") {
          planCalls += 1;
          const base = baseFetch
            ? await baseFetch(input, init)
            : new Response("Not found", { status: 404 });
          const payload = (await base.json()) as Record<string, unknown>;
          return new Response(
            JSON.stringify({
              ...payload,
              problem: visionSettled ? null : "Checking the vision server...",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return baseFetch ? baseFetch(input, init) : new Response("Not found", { status: 404 });
      }),
    );

    renderNativeSheet("verify_captions");
    const dialog = screen.getByRole("dialog", { name: "Verify captions" });

    // Initial cold /plan reports "Checking the vision server..." and keeps Run disabled.
    expect(await within(dialog).findByText("Checking the vision server...")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Run on 1 file" })).toBeDisabled();
    expect(planCalls).toBe(1);

    // Once GET /api/system/vision-llm resolves, JobSheet invalidates /plan and clears the warning.
    resolveVision(
      new Response(
        JSON.stringify({
          model: "qwen38",
          base_url: "http://127.0.0.1:8888/v1",
          served_model: null,
          thinking_choices: ["off", "on"],
          detail: null,
          reachable: true,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    await waitFor(() => {
      expect(within(dialog).getByRole("button", { name: "Run on 1 file" })).toBeEnabled();
    });
    expect(within(dialog).queryByText("Checking the vision server...")).toBeNull();
    expect(planCalls).toBe(2);
  });

  it("plans check_caption_rules and backup_captions via /plan and starts generically", async () => {
    const user = userEvent.setup();
    const { requestsTo } = installMockBackend({
      captionBackups: { [SUNSET.file.path]: "Earlier caption" },
    });
    const lintStartUrl = `/api/operations/check_caption_rules/start?path=${encodeURIComponent(FOLDER)}`;
    const backupStartUrl = `/api/operations/backup_captions/start?path=${encodeURIComponent(FOLDER)}`;
    const backupSummaryUrl = `/api/caption/backup/summary?path=${encodeURIComponent(FOLDER)}`;
    const restoreSampleUrl = `/api/operations/restore_captions/sample?path=${encodeURIComponent(FOLDER)}`;

    // Without caption rules saved yet, /plan reports the missing-rules problem.
    const lintMissing = renderNativeSheet("check_caption_rules");
    expect(await screen.findByText("Add caption rules in Instructions first.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run on 1 file" })).toBeDisabled();
    lintMissing.unmount();

    // Save rules via the mock endpoint, then reopen Lint captions.
    await fetch(`/api/caption-rules?path=${encodeURIComponent(FOLDER)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: MOCK_CAPTION_RULES_TEMPLATE }),
    });
    const lintReady = renderNativeSheet("check_caption_rules");
    const lintRun = await screen.findByRole("button", { name: "Run on 1 file" });
    await waitFor(() => expect(lintRun).toBeEnabled());
    await user.click(lintRun);
    await waitFor(() => expect(requestsTo(lintStartUrl, "POST")).toHaveLength(1));
    lintReady.unmount();

    // Backup captions loads lightweight summary metadata without calling restore /sample,
    // preserves existing backups by default, and overwrites only when checked.
    renderNativeSheet("backup_captions");
    expect(await screen.findByText(/1 caption\./)).toBeInTheDocument();
    expect(requestsTo(backupSummaryUrl, "GET").length).toBeGreaterThanOrEqual(1);
    expect(requestsTo(restoreSampleUrl, "POST")).toHaveLength(0);
    const overwriteBox = screen.getByRole("checkbox", { name: /Overwrite existing backups/ });
    expect(overwriteBox).not.toBeChecked();
    expect(await screen.findByRole("button", { name: "Run on 0 files" })).toBeDisabled();
    expect(screen.getByText("Already backed up")).toBeInTheDocument();

    await user.click(overwriteBox);
    const backupRun = await screen.findByRole("button", { name: "Run on 1 file" });
    await waitFor(() => expect(backupRun).toBeEnabled());
    await user.click(backupRun);
    await waitFor(() => expect(requestsTo(backupStartUrl, "POST")).toHaveLength(1));
    const [[, backupInit]] = requestsTo(backupStartUrl, "POST");
    expect(JSON.parse(String(backupInit?.body))).toEqual({ settings: { overwrite: true } });
  });

  it("plans restore_captions without eager diffs and opens Compare diffs on demand", async () => {
    const user = userEvent.setup();
    const { requestsTo } = installMockBackend({
      captionBackups: { [SUNSET.file.path]: "Earlier mountain caption" },
    });
    const planUrl = `/api/operations/restore_captions/plan?path=${encodeURIComponent(FOLDER)}`;
    const summaryUrl = `/api/caption/backup/summary?path=${encodeURIComponent(FOLDER)}`;
    const compareUrl = `/api/caption/backup/compare?path=${encodeURIComponent(FOLDER)}`;
    const restoreOneUrl = `/api/caption/backup/restore?path=${encodeURIComponent(SUNSET.file.path)}`;

    renderNativeSheet("restore_captions");
    const dialog = screen.getByRole("dialog", { name: "Restore captions" });
    expect(await within(dialog).findByRole("button", { name: "Run on 1 file" })).toBeEnabled();
    expect(
      await within(dialog).findByText(/1 caption differs from the backup/),
    ).toBeInTheDocument();
    expect(requestsTo(summaryUrl, "GET").length).toBeGreaterThanOrEqual(1);
    // Opening the Job sheet never loads the full compare manifest until requested.
    expect(requestsTo(compareUrl, "POST")).toHaveLength(0);

    // Opening Compare diffs launches the dedicated wide dialog over the Job sheet.
    await user.click(within(dialog).getByRole("button", { name: "Compare diffs..." }));
    const compareDialog = await screen.findByRole("dialog", { name: "Compare caption backup" });
    expect(
      await within(compareDialog).findByRole("heading", { level: 3, name: SUNSET.file.name }),
    ).toBeInTheDocument();
    expect(requestsTo(compareUrl, "POST").length).toBeGreaterThanOrEqual(1);

    // Restoring a single caption saves it and updates JobSheet's /plan when closed.
    const restoreBtn = within(compareDialog).getByRole("button", { name: "Restore this caption" });
    await waitFor(() => expect(restoreBtn).toBeEnabled());
    await user.click(restoreBtn);
    await waitFor(() => expect(requestsTo(restoreOneUrl, "POST")).toHaveLength(1));
    expect(await within(compareDialog).findByText("Restored from backup")).toBeInTheDocument();

    const footer = compareDialog.querySelector("footer")!;
    await user.click(within(footer).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(requestsTo(planUrl, "POST").length).toBeGreaterThanOrEqual(2));
    await waitFor(() => {
      expect(within(dialog).getByRole("button", { name: "Run on 0 files" })).toBeDisabled();
    });
  });

  it("summarizes native workflow steps via operationSummary and counts them via /plan", async () => {
    const { requestsTo } = installMockBackend({ thinkingChoices: ["off", "on"] });
    const workflow: Workflow = {
      name: "Caption pipeline",
      steps: [
        {
          on_failed_files: "stop",
          job_type: "auto_caption",
          settings: {
            thinking: "max",
            caption_audio: false,
            caption_format: "text",
          },
        },
        {
          on_failed_files: "stop",
          job_type: "batch_rename",
          settings: { stem: "alpine", start_number: 5 },
        },
      ],
    };

    renderWithQueryClient(
      <WorkflowRunDialog
        workflow={workflow}
        scope={{ kind: "folder", folderLabel: "Photos", itemCount: 3 }}
        stepCounts={[3, 3]}
        onEdit={() => {}}
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );

    expect(await screen.findByText("Thinking on")).toBeInTheDocument();
    expect(screen.getByText("alpine, numbered from 5")).toBeInTheDocument();

    const { wrapper } = queryWrapper();
    const { result } = renderHook(
      () => useStepCounts(FOLDER, { steps: workflow.steps, items: ITEMS, paths: null }),
      { wrapper },
    );

    await waitFor(() => expect(result.current).toEqual([3, 3]));
    expect(
      requestsTo(`/api/operations/auto_caption/plan?path=${encodeURIComponent(FOLDER)}`, "POST"),
    ).toHaveLength(1);
    expect(
      requestsTo(`/api/operations/batch_rename/plan?path=${encodeURIComponent(FOLDER)}`, "POST"),
    ).toHaveLength(1);
  });
});
