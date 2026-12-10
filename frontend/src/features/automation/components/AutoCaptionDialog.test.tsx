import { instructionFile } from "@/test/instructionFixtures";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type * as FolderInstructionsApi from "@/shared/api/folderInstructions";
import type * as JobsApi from "@/features/automation/api/jobs";
import type { VisionLlmState } from "@/features/automation/hooks/useVisionLlmInfo";
import type { VisionLlmInfo } from "@/features/automation/api/visionLlm";
import type { FolderInstructionsResponse, InstructionFileResponse } from "@/shared/types";
import { AutoCaptionDialog } from "./AutoCaptionDialog";
import {
  emptyAutomationSettings,
  type JobSettingsByType,
} from "@/features/automation/preferences/automationPreferences";
import { renderWithQueryClient } from "@/test/queryClient";
import type { ComponentProps } from "react";

const FOLDER = "C:/datasets/photos";

const DEFAULTS: JobSettingsByType["auto_caption"] = emptyAutomationSettings(FOLDER).auto_caption;

const fetchFolderInstructions = vi.fn<(...args: unknown[]) => unknown>();

vi.mock("@/shared/api/folderInstructions", async (importOriginal) => ({
  ...(await importOriginal<typeof FolderInstructionsApi>()),
  fetchFolderInstructions: (...args: unknown[]) => fetchFolderInstructions(...args),
}));

const previewAutoCaption = vi.fn<(...args: unknown[]) => Promise<unknown>>();

vi.mock("@/features/automation/api/jobs", async (importOriginal) => ({
  ...(await importOriginal<typeof JobsApi>()),
  previewAutoCaption: (...args: unknown[]) => previewAutoCaption(...args),
}));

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

/** What the hook reports once the server answered with `info`; `issue` as the hook words it. */
function served(info: Partial<VisionLlmInfo>, issue: string | null = null) {
  const unreachable = info.reachable === false;
  visionLlm.state = {
    ready: true,
    unreachable,
    service: unreachable ? "offline" : info.detail ? "warning" : "ready",
    issue,
    info: {
      model: "qwen38",
      baseUrl: "http://127.0.0.1:8888/v1",
      servedModel: null,
      thinkingChoices: null,
      detail: null,
      reachable: true,
      ...info,
    },
  };
}

const NO_FILE = instructionFile();

function instructionsResponse(
  sysprompt: Partial<InstructionFileResponse>,
): FolderInstructionsResponse {
  return {
    sysprompt: instructionFile(sysprompt),
    caption_rules: NO_FILE,
    caption_rules_template: "",
  };
}

beforeEach(() => {
  visionLlm.state = { ready: true, info: null, unreachable: false, service: "ready", issue: null };
  previewAutoCaption.mockReset();
  previewAutoCaption.mockRejectedValue(new Error("No preview in this test"));
  fetchFolderInstructions.mockReset();
  fetchFolderInstructions.mockResolvedValue(
    instructionsResponse({ has_file: true, text: "Describe the scene." }),
  );
});

function renderDialog(
  busy = false,
  onConfirm = vi.fn<ComponentProps<typeof AutoCaptionDialog>["onConfirm"]>(),
  overrides: Partial<JobSettingsByType["auto_caption"]> = {},
) {
  renderWithQueryClient(
    <AutoCaptionDialog
      scope={{ itemCount: 12, folderLabel: "Photos", kind: "folder" as const }}
      folderPath={FOLDER}
      initialSettings={{ ...DEFAULTS, ...overrides }}
      busy={busy}
      onConfirm={onConfirm}
      onCancel={vi.fn<() => void>()}
    />,
  );

  return onConfirm;
}

function audioCheckbox() {
  return screen.getByRole("checkbox", { name: "Caption audio" });
}

function preserveThinkingCheckbox() {
  return screen.getByRole("checkbox", { name: "Preserve thinking" });
}

function footer() {
  return screen.getByRole("dialog").querySelector("footer") as HTMLElement;
}

function confirm(user: ReturnType<typeof userEvent.setup>) {
  return user.click(screen.getByRole("button", { name: "Start auto-caption" }));
}

/** The Thinking row's choices, as submitted. */
function thinkingChoices() {
  const group = within(screen.getByRole("radiogroup", { name: "Thinking" }));
  return group.getAllByRole("radio").map((radio) => (radio as HTMLInputElement).value);
}

describe("AutoCaptionDialog", () => {
  it("starts at the strongest thinking choice, preserved, with audio off", () => {
    renderDialog();

    expect(screen.getByRole("radio", { name: "High" })).toBeChecked();
    expect(preserveThinkingCheckbox()).toBeChecked();
    expect(audioCheckbox()).not.toBeChecked();
  });

  it("offers every choice, weakest first, while the model's are unknown", () => {
    renderDialog();

    expect(thinkingChoices()).toEqual(["off", "low", "medium", "high"]);
  });

  it("offers only the loaded model's choices and moves a remembered one it lacks", async () => {
    served({
      servedModel: "C:/models/Qwen3.8-27B-Q4_K_XL.gguf",
      thinkingChoices: ["off", "low", "medium", "xhigh"],
    });
    const user = userEvent.setup();
    const onConfirm = renderDialog(false, undefined, { thinking: "max" });

    expect(await screen.findByText("Qwen3.8-27B-Q4_K_XL")).toBeInTheDocument();
    expect(thinkingChoices()).toEqual(["off", "low", "medium", "xhigh"]);
    expect(screen.getByRole("radio", { name: "Extra high" })).toBeChecked();

    await confirm(user);

    expect(onConfirm).toHaveBeenCalledWith({ ...DEFAULTS, thinking: "xhigh" });
  });

  it("moves off to the strongest level for a model that always thinks", async () => {
    served({
      servedModel: "Inkling-2-Mini",
      thinkingChoices: ["none", "low", "medium", "high", "max"],
    });
    const user = userEvent.setup();
    const onConfirm = renderDialog(false, undefined, { thinking: "off" });

    expect(thinkingChoices()).toEqual(["none", "low", "medium", "high", "max"]);
    expect(screen.getByRole("radio", { name: "Max" })).toBeChecked();
    expect(preserveThinkingCheckbox()).toBeEnabled();

    await confirm(user);

    expect(onConfirm).toHaveBeenCalledWith({ ...DEFAULTS, thinking: "max" });
  });

  it("offers only off and on for a model whose thinking is a switch", async () => {
    served({ servedModel: "gemma-4-31B", thinkingChoices: ["off", "on"] });
    const user = userEvent.setup();
    const onConfirm = renderDialog(false, undefined, { thinking: "high" });

    expect(thinkingChoices()).toEqual(["off", "on"]);
    expect(screen.getByRole("radio", { name: "On" })).toBeChecked();

    await user.click(screen.getByRole("radio", { name: "Off" }));
    await confirm(user);

    expect(onConfirm).toHaveBeenCalledWith({ ...DEFAULTS, thinking: "off" });
  });

  it("shows a fixed Off for a model that cannot think", async () => {
    served({ servedModel: "Qwen3-Omni-30B-A3B-Instruct", thinkingChoices: ["off"] });
    const user = userEvent.setup();
    const onConfirm = renderDialog(false, undefined, { thinking: "medium" });

    const off = screen.getByRole("radio", { name: "Off" });
    expect(off).toBeChecked();
    expect(off).toBeDisabled();
    expect(preserveThinkingCheckbox()).toBeDisabled();

    await confirm(user);

    expect(onConfirm).toHaveBeenCalledWith({ ...DEFAULTS, thinking: "off" });
  });

  it("shows the vision server ready in the action bar", () => {
    served({ servedModel: "Qwen3.8-27B", thinkingChoices: ["off", "low", "medium", "xhigh"] });
    renderDialog();

    expect(within(footer()).getByRole("status")).toHaveTextContent("Vision server ready");
  });

  it("puts what is wrong and the fix only in the status tooltip", async () => {
    const issue = "The server refused the API key. " + "Check the vision server in Settings.";
    served({ detail: "The server refused the API key" }, issue);
    const user = userEvent.setup();
    renderDialog();

    const status = within(footer()).getByRole("status");
    expect(status).toHaveTextContent("Vision server needs attention");
    expect(screen.queryByText(issue)).not.toBeInTheDocument();
    expect(thinkingChoices()).toEqual(["off", "low", "medium", "high"]);

    await user.hover(status);

    expect(await screen.findByRole("tooltip")).toHaveTextContent(issue);
  });

  it("shows its options while asking the vision server, with the choices loading", () => {
    visionLlm.state = {
      ready: false,
      info: null,
      unreachable: false,
      service: "checking",
      issue: null,
    };
    renderDialog();

    expect(within(footer()).getByRole("status")).toHaveTextContent("Checking the vision server...");
    expect(
      screen.getByRole("status", { name: "Loading the model's thinking choices..." }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("radiogroup", { name: "Thinking" })).not.toBeInTheDocument();
    expect(audioCheckbox()).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start auto-caption" })).toBeDisabled();
  });

  it("cannot start when the vision server does not answer", async () => {
    served({ detail: "The server did not answer", reachable: false });
    const user = userEvent.setup();
    renderDialog();

    const status = within(footer()).getByRole("status");
    expect(status).toHaveTextContent("Vision server offline");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start auto-caption" })).toBeDisabled();

    await user.hover(status);

    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "The vision server is not answering at http://127.0.0.1:8888/v1. Start it or check its " +
        "address in Settings.",
    );
  });

  it("submits the defaults with audio off", async () => {
    const user = userEvent.setup();
    const onConfirm = renderDialog();

    await confirm(user);

    // Max runs as High, the strongest choice while the model's are unknown.
    expect(onConfirm).toHaveBeenCalledWith({ ...DEFAULTS, thinking: "high" });
  });

  it("submits the audio choice once it is checked", async () => {
    const user = userEvent.setup();
    const onConfirm = renderDialog();

    await user.click(audioCheckbox());
    await confirm(user);

    expect(onConfirm).toHaveBeenCalledWith({ ...DEFAULTS, thinking: "high", caption_audio: true });
  });

  it("submits the thinking choices once they are changed", async () => {
    const user = userEvent.setup();
    const onConfirm = renderDialog();

    await user.click(screen.getByRole("radio", { name: "Low" }));
    await user.click(preserveThinkingCheckbox());
    await confirm(user);

    expect(onConfirm).toHaveBeenCalledWith({
      ...DEFAULTS,
      thinking: "low",
      preserve_thinking: false,
    });
  });

  it("disables Preserve thinking while thinking is off", async () => {
    const user = userEvent.setup();
    renderDialog();

    await user.click(screen.getByRole("radio", { name: "Off" }));

    expect(preserveThinkingCheckbox()).toBeDisabled();
  });

  it("carries the audio choice alongside thinking off", async () => {
    const user = userEvent.setup();
    const onConfirm = renderDialog();

    await user.click(screen.getByRole("radio", { name: "Off" }));
    await user.click(audioCheckbox());
    await confirm(user);

    expect(onConfirm).toHaveBeenCalledWith({ ...DEFAULTS, thinking: "off", caption_audio: true });
  });

  it("turns audio off for Ideogram 4, which skips videos, and keeps the choice", async () => {
    const user = userEvent.setup();
    const onConfirm = renderDialog(false, undefined, { caption_audio: true });

    expect(screen.getByRole("radio", { name: /^Prose/ })).toBeChecked();
    await user.click(screen.getByRole("radio", { name: /^Ideogram 4/ }));

    expect(audioCheckbox()).toBeDisabled();
    expect(audioCheckbox()).not.toBeChecked();
    await confirm(user);

    expect(onConfirm).toHaveBeenCalledWith({
      ...DEFAULTS,
      thinking: "high",
      caption_audio: true,
      caption_format: "ideogram",
    });
  });

  it("previews the files the chosen format captions", async () => {
    const user = userEvent.setup();
    renderDialog();

    await waitFor(() =>
      expect(previewAutoCaption).toHaveBeenLastCalledWith(
        FOLDER,
        undefined,
        "text",
        expect.anything(),
      ),
    );
    await user.click(screen.getByRole("radio", { name: /^Ideogram 4/ }));

    await waitFor(() =>
      expect(previewAutoCaption).toHaveBeenLastCalledWith(
        FOLDER,
        undefined,
        "ideogram",
        expect.anything(),
      ),
    );
  });

  it("holds the count's place with a skeleton until the preview answers", async () => {
    let answer: (value: unknown) => void = () => {};
    previewAutoCaption.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    renderDialog();

    expect(screen.getByRole("status", { name: "Counting captions..." })).toBeInTheDocument();
    answer({
      total: 2,
      drafts: 2,
      from_scratch: 0,
      long_enough: 0,
      unreadable: 0,
      complete: 0,
      videos: 0,
    });

    expect(await screen.findByText("2 drafts to expand.")).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Counting captions..." })).not.toBeInTheDocument();
  });

  it("disables its controls while the job is starting", () => {
    renderDialog(true);

    expect(audioCheckbox()).toBeDisabled();
    expect(screen.getByRole("radio", { name: /^Ideogram 4/ })).toBeDisabled();
    expect(screen.getByRole("radio", { name: "Medium" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Starting..." })).toBeDisabled();
  });
});

describe("AutoCaptionDialog saved settings", () => {
  it("starts from the settings the last run used", () => {
    renderDialog(false, vi.fn(), {
      thinking: "off",
      caption_audio: true,
      preserve_thinking: false,
    });

    expect(audioCheckbox()).toBeChecked();
    expect(screen.getByRole("radio", { name: "Off" })).toBeChecked();
  });
});

describe("AutoCaptionDialog system prompt source", () => {
  it.each(["invalid", "empty", "unreadable"] as const)(
    "cannot start with an %s prompt",
    async (status) => {
      const prompt = instructionFile({ has_file: true, text: "Plain text." });
      prompt.state = { ...prompt.state, status, message: "The prompt cannot be used." };
      fetchFolderInstructions.mockResolvedValue(instructionsResponse(prompt));
      const onConfirm = renderDialog();
      expect(await screen.findByRole("alert")).toHaveTextContent("The prompt cannot be used.");
      expect(screen.getByRole("button", { name: "Start auto-caption" })).toBeDisabled();
      expect(onConfirm).not.toHaveBeenCalled();
    },
  );

  it("names the folder's own system prompt above the options", async () => {
    renderDialog();

    expect(await screen.findByText(".sysprompt")).toBeInTheDocument();
    expect(within(footer()).queryByText(".sysprompt")).not.toBeInTheDocument();
    expect(document.querySelector(".dialog-facts")).toHaveTextContent("Uses .sysprompt");
    expect(fetchFolderInstructions).toHaveBeenCalledWith(FOLDER, expect.anything());
  });

  it("names the parent folder an inherited system prompt lives in", async () => {
    fetchFolderInstructions.mockResolvedValue(
      instructionsResponse({
        parent_folder: "C:/datasets",
        parent_relative_path: "../.sysprompt",
        parent_text: "Describe the scene.",
      }),
    );
    renderDialog();

    fireEvent.mouseEnter((await screen.findByText("../.sysprompt")).parentElement!);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("C:/datasets\\.sysprompt");
  });

  it("offers no way to edit the system prompt from the dialog", async () => {
    renderDialog();

    await screen.findByText(".sysprompt");

    expect(screen.queryByRole("button", { name: /Edit/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("cannot start when the system prompt cannot be read", async () => {
    fetchFolderInstructions.mockRejectedValue(new Error("Failed to read the file"));
    const onConfirm = renderDialog();

    expect(await screen.findByRole("alert")).toHaveTextContent("Failed to read the file");
    expect(screen.queryByText(/^Uses/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start auto-caption" })).toBeDisabled();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
