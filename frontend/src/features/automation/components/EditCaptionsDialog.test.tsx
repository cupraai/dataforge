import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { previewCaptionEdits } from "@/features/automation/api/jobs";
import {
  emptyAutomationSettings,
  type JobSettingsByType,
} from "@/features/automation/preferences/automationPreferences";
import { EditCaptionsDialog } from "./EditCaptionsDialog";
import { renderWithQueryClient } from "@/test/queryClient";
import type { VisionLlmState } from "@/features/automation/hooks/useVisionLlmInfo";
import type { ComponentProps } from "react";
import { installMockBackend } from "@/test/mockBackend";

const READY_VISION_LLM: VisionLlmState = {
  ready: true,
  info: null,
  unreachable: false,
  service: "ready",
  issue: null,
};

const visionLlm = vi.hoisted(() => ({
  state: {
    ready: true,
    info: null,
    unreachable: false,
    service: "ready",
    issue: null,
  } as VisionLlmState,
}));

vi.mock("@/features/automation/hooks/useVisionLlmInfo", () => ({
  useVisionLlmInfo: () => visionLlm.state,
}));

vi.mock("@/features/automation/api/jobs", () => ({
  previewCaptionEdits: vi.fn<typeof previewCaptionEdits>(),
}));

/** The Preview field's live region; the action bar has a status of its own. */
function previewPanel(): HTMLElement {
  return screen
    .getByText(/Preview/, { selector: ".field__label" })
    .closest(".caption-preview-field")!
    .querySelector(".caption-preview") as HTMLElement;
}

const DEFAULTS: JobSettingsByType["edit_captions"] =
  emptyAutomationSettings("C:/datasets/photos").edit_captions;

function buildDialog(
  overrides: Partial<JobSettingsByType["edit_captions"]> = {},
  onConfirm = vi.fn<ComponentProps<typeof EditCaptionsDialog>["onConfirm"]>(),
  selectedPaths?: string[],
  onCancel = vi.fn<() => void>(),
) {
  return (
    <EditCaptionsDialog
      scope={{ itemCount: 12, folderLabel: "Photos", kind: "folder" as const }}
      initialSettings={{ ...DEFAULTS, ...overrides }}
      folderPath="C:/datasets/photos"
      selectedPaths={selectedPaths}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}

function renderDialog(
  overrides: Partial<JobSettingsByType["edit_captions"]> = {},
  onConfirm = vi.fn<ComponentProps<typeof EditCaptionsDialog>["onConfirm"]>(),
  selectedPaths?: string[],
  onCancel = vi.fn<() => void>(),
) {
  renderWithQueryClient(buildDialog(overrides, onConfirm, selectedPaths, onCancel));

  return onConfirm;
}

const INSTRUCTION_TEXT = "Rewrite in present tense.";

function instructionField() {
  return screen.getByLabelText("Instruction");
}

function backupCheckbox() {
  return screen.getByLabelText("Back up captions first");
}

function confirm(user: ReturnType<typeof userEvent.setup>) {
  return user.click(screen.getByRole("button", { name: "Start edit captions" }));
}

beforeEach(() => {
  installMockBackend();
});

describe("EditCaptionsDialog", () => {
  beforeEach(() => {
    visionLlm.state = { ...READY_VISION_LLM };
    vi.mocked(previewCaptionEdits).mockReset();
  });

  it("places the folder's system prompt before the instruction when asked", async () => {
    const user = userEvent.setup();
    const onConfirm = renderDialog({ instruction: INSTRUCTION_TEXT });

    await user.click(screen.getByRole("button", { name: "System prompt: Off" }));
    await user.click(
      within(await screen.findByRole("dialog", { name: "System prompt" })).getByRole("button", {
        name: /^Before/,
      }),
    );
    await confirm(user);

    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({ sysprompt_placement: "before" }),
    );
  });

  it("only previews on request with the current selection and model settings", async () => {
    const user = userEvent.setup();
    vi.mocked(previewCaptionEdits).mockResolvedValue({
      samples: [
        { name: "one.png", before: "a dog", after: "a cat", error: null },
        { name: "two.png", before: "a lake", after: "a lake", error: null },
      ],
    });
    const paths = ["C:/datasets/photos/one.png", "C:/datasets/photos/two.png"];
    const onConfirm = renderDialog(
      {
        instruction: "  Replace dog with cat.  ",
        thinking: "low",
        preserve_thinking: false,
      },
      vi.fn(),
      paths,
    );
    expect(previewCaptionEdits).not.toHaveBeenCalled();
    // The button sits with the results it produces, not in the action bar.
    const dryRun = screen.getByRole("button", { name: "Dry run" });
    expect(dryRun.closest(".caption-preview-field")).not.toBeNull();
    expect(dryRun.closest("footer")).toBeNull();
    expect(previewPanel()).toHaveTextContent(/Dry run rewrites up to \d+ readable/);
    await user.click(screen.getByRole("button", { name: "Dry run" }));
    await waitFor(() => expect(previewPanel()).toHaveTextContent("one.png"));
    expect(screen.getByText("dog").tagName).toBe("DEL");
    expect(screen.getByText("cat").tagName).toBe("INS");
    const [changed, unchanged] = within(previewPanel()).getAllByRole("listitem");
    expect(within(changed).getByText("−1").parentElement).toHaveTextContent("−1+1");
    expect(within(unchanged).getByText("Unchanged")).toBeInTheDocument();
    expect(previewPanel()).toHaveTextContent("2 sample edits; nothing was saved.");
    expect(unchanged).toHaveTextContent("a lake");
    expect(previewCaptionEdits).toHaveBeenCalledWith(
      "C:/datasets/photos",
      {
        instruction: "Replace dog with cat.",
        thinking: "low",
        preserve_thinking: false,
        vision: false,
        sysprompt_placement: "off",
        paths,
      },
      expect.any(AbortSignal),
    );
    expect(onConfirm).not.toHaveBeenCalled();

    await user.clear(instructionField());
    await user.type(instructionField(), "Drop colours.");
    expect(screen.queryByText("one.png")).not.toBeInTheDocument();
    expect(previewCaptionEdits).toHaveBeenCalledTimes(1);
  });

  it("blocks starting a job while previewing and clears results when model settings change", async () => {
    const user = userEvent.setup();
    let finish!: (value: Awaited<ReturnType<typeof previewCaptionEdits>>) => void;
    vi.mocked(previewCaptionEdits).mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const onConfirm = renderDialog({ instruction: "Drop colours." });
    await user.click(screen.getByRole("button", { name: "Dry run" }));
    expect(screen.getByRole("button", { name: "Start edit captions" })).toBeDisabled();
    expect(instructionField()).toBeDisabled();
    expect(previewPanel()).toHaveAttribute("aria-busy", "true");
    expect(onConfirm).not.toHaveBeenCalled();
    await act(async () => {
      finish({ samples: [{ name: "one.png", before: "a red dog", after: "a dog", error: null }] });
    });
    expect(await screen.findByText("one.png")).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "Medium" }));
    expect(screen.queryByText("one.png")).not.toBeInTheDocument();
  });

  it("shows request failures, per-caption errors, and empty previews with a retry action", async () => {
    const user = userEvent.setup();
    vi.mocked(previewCaptionEdits)
      .mockRejectedValueOnce(new Error("Model unavailable."))
      .mockResolvedValueOnce({
        samples: [
          {
            name: "one.png",
            before: "a dog",
            after: null,
            error: "The model returned too little text.",
          },
        ],
      })
      .mockResolvedValueOnce({ samples: [] });
    renderDialog({ instruction: "Drop colours." });
    const previewButton = () => screen.getByRole("button", { name: "Dry run" });
    await user.click(previewButton());
    await waitFor(() => expect(previewPanel()).toHaveTextContent("Model unavailable."));
    await user.click(previewButton());
    await waitFor(() => expect(previewPanel()).toHaveTextContent("too little text"));
    await user.click(previewButton());
    await waitFor(() =>
      expect(previewPanel()).toHaveTextContent("No readable captions found in this scope."),
    );
  });

  it("refuses to preview a blank instruction", async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.click(screen.getByRole("button", { name: "Dry run" }));
    expect(previewCaptionEdits).not.toHaveBeenCalled();
    expect(instructionField()).toHaveFocus();
    expect(screen.getByRole("alert")).toHaveTextContent("Enter an instruction for the edit.");
  });

  it("uses Enter on the dry run button to preview without starting the job", async () => {
    const user = userEvent.setup();
    vi.mocked(previewCaptionEdits).mockResolvedValue({ samples: [] });
    const onConfirm = renderDialog({ instruction: "Drop colours." });
    const clock = vi.spyOn(performance, "now").mockReturnValue(performance.now() + 1000);
    try {
      screen.getByRole("button", { name: "Dry run" }).focus();
      await user.keyboard("{Enter}");
      await waitFor(() => expect(previewCaptionEdits).toHaveBeenCalledTimes(1));
      expect(onConfirm).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
    }
  });

  it("starts from the settings the last run used", () => {
    renderDialog({
      thinking: "low",
      preserve_thinking: false,
      instruction: "Rewrite in present tense.",
    });

    expect(instructionField()).toHaveValue("Rewrite in present tense.");
    expect(screen.getByLabelText("Preserve thinking")).not.toBeChecked();
    expect(screen.getByRole("radio", { name: "Low" })).toBeChecked();
  });

  it("ticks the backup box however the last run was started", () => {
    // The dangerous state is the unticked one, so it is never restored.
    renderDialog({ instruction: "Rewrite in present tense." });

    expect(backupCheckbox()).toBeChecked();
  });

  it("warns that backups overwrite and guards closing once backup is unchecked", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn<() => void>();
    renderDialog({ instruction: INSTRUCTION_TEXT }, vi.fn(), undefined, onCancel);
    const backup = backupCheckbox();

    expect(backup).toHaveAccessibleDescription(/Existing backups are overwritten\./);

    await user.click(backup);
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    const prompt = await screen.findByRole("alertdialog", { name: "Discard changes?" });
    expect(onCancel).not.toHaveBeenCalled();

    await user.click(within(prompt).getByRole("button", { name: "Discard" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("disables dry run and start until the vision server is ready and reachable", () => {
    const onConfirm = vi.fn<ComponentProps<typeof EditCaptionsDialog>["onConfirm"]>();
    const onCancel = vi.fn<() => void>();
    const ui = () => buildDialog({ instruction: INSTRUCTION_TEXT }, onConfirm, undefined, onCancel);

    visionLlm.state = {
      ready: false,
      info: null,
      unreachable: false,
      service: "checking",
      issue: null,
    };
    const { rerender } = renderWithQueryClient(ui());

    expect(screen.getByRole("button", { name: "Dry run" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Start edit captions" })).toBeDisabled();

    visionLlm.state = {
      ready: true,
      info: null,
      unreachable: true,
      service: "offline",
      issue: null,
    };
    rerender(ui());

    expect(screen.getByRole("button", { name: "Dry run" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Start edit captions" })).toBeDisabled();

    visionLlm.state = { ...READY_VISION_LLM };
    rerender(ui());

    expect(screen.getByRole("button", { name: "Dry run" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Start edit captions" })).toBeEnabled();
  });

  it("submits the instruction, the model controls and the backup choice", async () => {
    const user = userEvent.setup();
    const onConfirm = renderDialog({
      thinking: "low",
      preserve_thinking: true,
      instruction: "Rewrite in present tense.",
    });

    await user.click(backupCheckbox());
    await confirm(user);

    expect(onConfirm).toHaveBeenCalledWith({
      thinking: "low",
      instruction: "Rewrite in present tense.",
      preserve_thinking: true,
      vision: false,
      sysprompt_placement: "off",
      backup: false,
    });
  });

  it("submits a cleared Preserve thinking box", async () => {
    const user = userEvent.setup();
    const onConfirm = renderDialog({
      thinking: "medium",
      preserve_thinking: true,
      instruction: "Rewrite in present tense.",
    });

    await user.click(screen.getByLabelText("Preserve thinking"));
    await confirm(user);

    expect(onConfirm).toHaveBeenCalledWith({
      thinking: "medium",
      instruction: "Rewrite in present tense.",
      preserve_thinking: false,
      vision: false,
      sysprompt_placement: "off",
      backup: true,
    });
  });

  it("sends the media with each caption once Send media is checked", async () => {
    const user = userEvent.setup();
    vi.mocked(previewCaptionEdits).mockResolvedValue({ samples: [] });
    const onConfirm = renderDialog({ instruction: "Add the clothing colours." });
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAccessibleDescription(/Only the caption text is sent/);

    await user.click(screen.getByLabelText("Send media"));
    expect(dialog).toHaveAccessibleDescription(/sent with its image or video keyframes/);
    await user.click(screen.getByRole("button", { name: "Dry run" }));
    await waitFor(() => expect(previewCaptionEdits).toHaveBeenCalledTimes(1));
    expect(vi.mocked(previewCaptionEdits).mock.calls[0]?.[1]).toMatchObject({ vision: true });
    await confirm(user);

    expect(onConfirm).toHaveBeenCalledWith({
      thinking: "high",
      instruction: "Add the clothing colours.",
      preserve_thinking: true,
      vision: true,
      sysprompt_placement: "off",
      backup: true,
    });
  });

  it("trims the instruction before starting", async () => {
    const user = userEvent.setup();
    const onConfirm = renderDialog({ instruction: "  Drop the colours.  " });

    await confirm(user);

    expect(onConfirm).toHaveBeenCalledWith({
      thinking: "high",
      instruction: "Drop the colours.",
      preserve_thinking: true,
      vision: false,
      sysprompt_placement: "off",
      backup: true,
    });
  });

  it("refuses a blank instruction", async () => {
    const user = userEvent.setup();
    const onConfirm = renderDialog({ instruction: "   " });

    await confirm(user);

    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Enter an instruction for the edit.");
  });

  it("clears the error once the instruction is typed", async () => {
    const user = userEvent.setup();
    renderDialog({ instruction: "" });

    await confirm(user);
    expect(screen.queryByRole("alert")).not.toBeNull();

    await user.type(instructionField(), "Rewrite in present tense.");

    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("disables Preserve thinking while thinking is off", () => {
    renderDialog({ thinking: "off" });

    expect(screen.getByRole("radio", { name: "Off" })).toBeChecked();
    expect(screen.getByLabelText("Preserve thinking")).toBeDisabled();
    expect(screen.getByRole("radio", { name: "Medium" })).toBeEnabled();
  });

  it("confirms without writing preferences of its own", async () => {
    // Starting the job is what stores these, exactly as it is for every other dialog.
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const user = userEvent.setup();
    const onConfirm = renderDialog({ instruction: "Rewrite in present tense." });

    await confirm(user);

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls.filter(([url]) => String(url).includes("/api/preferences"))).toEqual(
      [],
    );
    fetchSpy.mockRestore();
  });
});
