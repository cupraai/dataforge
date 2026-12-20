import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import { HOME_PATH } from "@/test/fixtures";
import { installMockBackend } from "@/test/mockBackend";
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
) {
  const backend = installMockBackend({ workflows });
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
  await user.click(screen.getByRole("button", { name: `Add ${label}` }));
}

describe("WorkflowEditorDialog", () => {
  it("builds a workflow from job dialogs and saves it", async () => {
    const user = userEvent.setup();
    const { requestsTo } = renderEditor();

    await user.type(screen.getByLabelText("Name"), "Prep");
    await addStep(user, "Resize");
    const resize = await screen.findByRole("dialog", { name: "Resize" });
    const megapixels = within(resize).getByLabelText("Megapixels");
    await user.clear(megapixels);
    await user.type(megapixels, "1");
    await user.click(within(resize).getByRole("button", { name: "Save step" }));

    await waitFor(() => expect(stepCards()).toHaveLength(1));
    expect(stepCards()[0]).toHaveTextContent("1 MP · multiple of 32");
    // A job with nothing to set goes straight in, without a dialog.
    await addStep(user, "Strip metadata");
    expect(stepCards()).toHaveLength(2);

    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(requestsTo("/api/workflows", "PUT")).toHaveLength(1));
    const [[, init]] = requestsTo("/api/workflows", "PUT");
    const body = JSON.parse(init?.body as string) as { workflow: Workflow };
    expect(body.workflow.name).toBe("Prep");
    expect(body.workflow.steps.map((step) => step.job_type)).toEqual(["resize", "strip_metadata"]);
    expect(body.workflow.steps[0].settings).toMatchObject({ megapixels: 1, multiple: 32 });
    // Never starts a job: the dialog only configured a step.
    expect(
      requestsTo(`/api/automation/resize?path=${encodeURIComponent(HOME_PATH)}`, "POST"),
    ).toEqual([]);
  });

  it("lets a step go on past failed files, and keeps that when its settings change", async () => {
    const user = userEvent.setup();
    const { requestsTo } = renderEditor([prep], "Prep");

    // The last step has nothing after it to stop.
    expect(
      screen.queryByRole("radiogroup", { name: "If Strip metadata has failed files" }),
    ).toBeNull();
    const choice = screen.getByRole("radiogroup", { name: "If Resize has failed files" });
    expect(within(choice).getByRole("radio", { name: "Stop" })).toBeChecked();
    await user.click(within(choice).getByRole("radio", { name: "Continue" }));
    await user.click(screen.getByRole("button", { name: "Edit Resize settings" }));
    const resize = await screen.findByRole("dialog", { name: "Resize" });
    await user.click(within(resize).getByRole("button", { name: "Save step" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Resize" })).not.toBeInTheDocument();
    });
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(requestsTo("/api/workflows", "PUT")).toHaveLength(1));
    const [[, init]] = requestsTo("/api/workflows", "PUT");
    const body = JSON.parse(init?.body as string) as { workflow: Workflow };
    expect(body.workflow.steps.map((step) => step.on_failed_files)).toEqual(["continue", "stop"]);
  });

  it("edits a step's settings in its own dialog, opened with the step's values", async () => {
    const user = userEvent.setup();
    renderEditor([prep], "Prep");

    await user.click(screen.getByRole("button", { name: "Edit Resize settings" }));
    const resize = await screen.findByRole("dialog", { name: "Resize" });

    expect(within(resize).getByLabelText("Megapixels")).toHaveValue(1);
    expect(within(resize).getByLabelText("Multiple of (px)")).toHaveValue(16);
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
    const dialog = await screen.findByRole("dialog", { name: "Auto-caption" });
    await user.click(within(dialog).getByRole("checkbox", { name: "Caption audio" }));
    await user.click(within(dialog).getByRole("button", { name: "Save step" }));
    expect(stepCards()[0]).toHaveAccessibleName("Step 1: Auto-caption");

    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(requestsTo("/api/workflows", "PUT")).toHaveLength(1));
    const [[, init]] = requestsTo("/api/workflows", "PUT");
    expect(JSON.parse(init?.body as string).workflow.steps).toMatchObject([
      { job_type: "auto_caption", settings: { caption_audio: true } },
    ]);
  });
  it("reorders with the move buttons and Alt+Arrow keys", async () => {
    const user = userEvent.setup();
    renderEditor([prep], "Prep");

    await user.click(screen.getByRole("button", { name: "Move Strip metadata up" }));
    expect(stepCards()[0]).toHaveAccessibleName("Step 1: Strip metadata");

    screen.getByRole("button", { name: "Move Strip metadata down" }).focus();
    await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
    expect(stepCards()[0]).toHaveAccessibleName("Step 1: Resize");

    await user.click(screen.getByRole("button", { name: "Remove Strip metadata" }));
    expect(stepCards()).toHaveLength(1);
  });

  it("keeps Rename the last step", async () => {
    const user = userEvent.setup();
    renderEditor([prep], "Prep");

    await addStep(user, "Rename");
    const rename = await screen.findByRole("dialog", { name: "Rename" });
    await user.type(within(rename).getByLabelText("Name stem"), "photo");
    await user.click(within(rename).getByRole("button", { name: "Save step" }));

    await waitFor(() => expect(stepCards()).toHaveLength(3));
    expect(screen.getByRole("button", { name: "Add Strip metadata" })).toBeDisabled();
    expect(screen.getByText("Nothing can follow Rename")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Move Rename up" })).toBeDisabled();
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

  it("runs a saved, clean workflow from the editor", async () => {
    const user = userEvent.setup();
    const { onRun } = renderEditor([prep], "Prep");

    const runButton = screen.getByRole("button", { name: "Run..." });
    expect(runButton).toBeEnabled();
    await user.click(runButton);

    expect(onRun).toHaveBeenCalledExactlyOnceWith("Prep");
  });

  it("disables Run... while a workflow is unsaved or modified", async () => {
    const user = userEvent.setup();
    const first = renderEditor();

    expect(screen.getByRole("button", { name: "Run..." })).toBeDisabled();
    await user.type(screen.getByLabelText("Name"), "Quick");
    await addStep(user, "Strip metadata");
    expect(screen.getByRole("button", { name: "Run..." })).toBeDisabled();
    first.unmount();

    renderEditor([prep], "Prep");
    expect(screen.getByRole("button", { name: "Run..." })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Remove Strip metadata" }));
    expect(screen.getByRole("button", { name: "Run..." })).toBeDisabled();
  });
});
