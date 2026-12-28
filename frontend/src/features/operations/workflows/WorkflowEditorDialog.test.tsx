import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import { HOME_PATH } from "@/test/fixtures";
import { installMockBackend, type MockBackendOptions } from "@/test/mockBackend";
import { renderWithQueryClient } from "@/test/queryClient";
import type { Workflow } from "@/shared/types";
import { WorkflowEditorDialog } from "./WorkflowEditorDialog";
import type * as Notifications from "@/shared/notifications/notifications";

vi.mock("@/shared/notifications/notifications", async (importOriginal) => ({
  ...(await importOriginal<typeof Notifications>()),
  useNotify: () => vi.fn<ReturnType<typeof Notifications.useNotify>>(),
}));

const stepDialogs = {
  folderPath: HOME_PATH,
  folderLabel: "Photos",
  itemCount: 4,
  folderItemCount: 4,
  scopeKind: "folder" as const,
  comfyEditPresetsAvailable: false,
};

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

function renderEditor(
  workflows: Workflow[] = [],
  initialName: string | null = null,
  scope: Partial<typeof stepDialogs & { getJobPaths: () => string[] }> = {},
  options: MockBackendOptions = {},
) {
  const backend = installMockBackend({ ...options, workflows });
  const onClose = vi.fn<() => void>();
  const onRun = vi.fn<(name: string) => void>();
  const result = renderWithQueryClient(
    <WorkflowEditorDialog
      workflows={workflows}
      initialName={initialName}
      stepDialogs={{ ...stepDialogs, ...scope }}
      onRun={onRun}
      onClose={onClose}
    />,
  );
  return { ...backend, ...result, onClose, onRun };
}

function stepCards() {
  return within(screen.getByRole("list", { name: "Steps" })).getAllByRole("listitem");
}

async function addStep(user: ReturnType<typeof userEvent.setup>, label: string) {
  const addBtn = screen.getByRole("button", { name: "Add step" });
  if (addBtn.getAttribute("aria-pressed") !== "true") {
    await user.click(addBtn);
  }
  await user.click(screen.getByRole("option", { name: label }));
}

describe("WorkflowEditorDialog", () => {
  it("builds a workflow inline without nested dialogs and saves it", async () => {
    const user = userEvent.setup();
    const { requestsTo } = renderEditor();

    await user.type(screen.getByLabelText("Name"), "Prep");
    await addStep(user, "Resize");

    const settingsRegion = screen.getByRole("region", { name: "Step settings" });
    fireEvent.change(within(settingsRegion).getByLabelText("Megapixels"), {
      target: { value: "1" },
    });

    expect(stepCards()).toHaveLength(1);
    expect(stepCards()[0]).toHaveTextContent("1 MP · multiple of 32");

    await addStep(user, "Strip metadata");
    expect(stepCards()).toHaveLength(2);

    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(requestsTo("/api/workflows", "PUT")).toHaveLength(1));
    const [[, init]] = requestsTo("/api/workflows", "PUT");
    const body = JSON.parse(init?.body as string) as { workflow: Workflow };
    expect(body.workflow.name).toBe("Prep");
    expect(body.workflow.steps.map((step) => step.job_type)).toEqual(["resize", "strip_metadata"]);
    expect(body.workflow.steps[0].settings).toMatchObject({ megapixels: 1, multiple: 32 });
    // Never starts a job: the editor only configures steps.
    expect(
      requestsTo(`/api/operations/resize/start?path=${encodeURIComponent(HOME_PATH)}`, "POST"),
    ).toEqual([]);
  });

  it("lets a step go on past failed files, and keeps that when its settings change", async () => {
    const user = userEvent.setup();
    const { requestsTo } = renderEditor([prep], "Prep");

    // The last step has nothing after it to stop.
    expect(
      screen.queryByRole("button", { name: /^If Strip metadata has failed files/ }),
    ).toBeNull();
    const connector = screen.getByRole("button", { name: "If Resize has failed files: stop" });
    await user.click(connector);
    expect(
      screen.getByRole("button", { name: "If Resize has failed files: continue" }),
    ).toBeInTheDocument();

    const settingsRegion = screen.getByRole("region", { name: "Step settings" });
    await user.selectOptions(within(settingsRegion).getByLabelText("Multiple of (px)"), "32");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(requestsTo("/api/workflows", "PUT")).toHaveLength(1));
    const [[, init]] = requestsTo("/api/workflows", "PUT");
    const body = JSON.parse(init?.body as string) as { workflow: Workflow };
    expect(body.workflow.steps.map((step) => step.on_failed_files)).toEqual(["continue", "stop"]);
  });

  it("edits a step's settings inline, opened with the step's values", () => {
    renderEditor([prep], "Prep");

    const settingsRegion = screen.getByRole("region", { name: "Step settings" });
    expect(within(settingsRegion).getByLabelText("Megapixels")).toHaveValue("1");
    expect(within(settingsRegion).getByLabelText("Multiple of (px)")).toHaveValue("16");
  });

  it("configures Auto-caption when the current folder has no system prompt or files in scope", async () => {
    const user = userEvent.setup();
    const { requestsTo } = renderEditor([], null, {
      folderPath: "C:\\Empty",
      folderLabel: "Empty",
      itemCount: 0,
      folderItemCount: 0,
      getJobPaths: () => [],
    });

    await user.type(screen.getByLabelText("Name"), "Caption media");
    await addStep(user, "Auto-caption");
    const settingsRegion = screen.getByRole("region", { name: "Step settings" });
    await user.click(within(settingsRegion).getByRole("switch", { name: /^Caption audio/ }));
    expect(stepCards()[0]).toHaveAccessibleName("Step 1: Auto-caption");

    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(requestsTo("/api/workflows", "PUT")).toHaveLength(1));
    const [[, init]] = requestsTo("/api/workflows", "PUT");
    expect(JSON.parse(init?.body as string).workflow.steps).toMatchObject([
      { job_type: "auto_caption", settings: { caption_audio: true } },
    ]);
  });

  it("names a step's thinking on its card as its form shows it", async () => {
    const user = userEvent.setup();
    const captions: Workflow = {
      name: "Captions",
      steps: [
        prep.steps[0],
        {
          on_failed_files: "stop",
          job_type: "auto_caption",
          settings: {
            thinking: "max",
            preserve_thinking: true,
            caption_audio: false,
            caption_format: "text",
          },
        },
      ],
    };
    renderEditor([captions], "Captions", {}, { thinkingChoices: ["off", "on"] });

    // The card is right before its step is opened.
    await waitFor(() => expect(stepCards()[1]).toHaveTextContent("Thinking on"));

    await user.click(within(stepCards()[1]).getByRole("button", { name: /^Auto-caption/ }));
    const thinking = await screen.findByRole("radiogroup", { name: "Thinking" });
    expect(within(thinking).getByRole("radio", { name: "On" })).toBeChecked();
  });

  it("reorders with Alt+Arrow keys and removes steps", async () => {
    const user = userEvent.setup();
    renderEditor([prep], "Prep");

    const stripBtn = within(stepCards()[1]).getByRole("button", { name: /^Strip metadata/ });
    await user.click(stripBtn);
    await user.keyboard("{Alt>}{ArrowUp}{/Alt}");
    expect(stepCards()[0]).toHaveAccessibleName("Step 1: Strip metadata");

    const movedBtn = within(stepCards()[0]).getByRole("button", { name: /^Strip metadata/ });
    movedBtn.focus();
    await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
    expect(stepCards()[0]).toHaveAccessibleName("Step 1: Resize");

    await user.click(screen.getByRole("button", { name: "Remove Strip metadata" }));
    expect(stepCards()).toHaveLength(1);
  });

  it("keeps Rename the last step", async () => {
    const user = userEvent.setup();
    renderEditor([prep], "Prep");

    await addStep(user, "Rename");
    const settingsRegion = screen.getByRole("region", { name: "Step settings" });
    await user.type(within(settingsRegion).getByLabelText("Name stem"), "photo");

    expect(stepCards()).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Add step" })).toBeDisabled();
    expect(screen.getByText("Nothing can follow Rename")).toBeInTheDocument();

    const renameBtn = within(stepCards()[2]).getByRole("button", { name: /^Rename/ });
    renameBtn.focus();
    await user.keyboard("{Alt>}{ArrowUp}{/Alt}");
    expect(stepCards()[2]).toHaveAccessibleName("Step 3: Rename");
  });

  it("asks before closing with unsaved changes", async () => {
    const user = userEvent.setup();
    const { onClose } = renderEditor([prep], "Prep");

    await user.click(screen.getByRole("button", { name: "Remove Strip metadata" }));
    await user.click(screen.getByRole("button", { name: "Close" }));

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("refuses a name another workflow already has", async () => {
    const user = userEvent.setup();
    renderEditor([prep]);

    await user.type(screen.getByLabelText("Name"), "prep");
    await addStep(user, "Strip metadata");

    expect(screen.getByRole("alert")).toHaveTextContent('A workflow named "prep" already exists');
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("runs a saved, clean workflow and disables Run... while unsaved or modified", async () => {
    const user = userEvent.setup();
    const first = renderEditor();

    expect(screen.getByRole("button", { name: "Run..." })).toBeDisabled();
    await user.type(screen.getByLabelText("Name"), "Quick");
    await addStep(user, "Strip metadata");
    expect(screen.getByRole("button", { name: "Run..." })).toBeDisabled();
    first.unmount();

    const { onRun } = renderEditor([prep], "Prep");
    const runButton = screen.getByRole("button", { name: "Run..." });
    expect(runButton).toBeEnabled();
    await user.click(runButton);
    expect(onRun).toHaveBeenCalledExactlyOnceWith("Prep");

    await user.click(screen.getByRole("button", { name: "Remove Strip metadata" }));
    expect(screen.getByRole("button", { name: "Run..." })).toBeDisabled();
  });
});
