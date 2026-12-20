import { instructionFile } from "@/test/instructionFixtures";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type * as FolderInstructionsApi from "@/shared/api/folderInstructions";
import type { FolderInstructionsResponse, InstructionFileResponse } from "@/shared/types";
import { CheckCaptionRulesDialog } from "./CheckCaptionRulesDialog";
import { renderWithQueryClient } from "@/test/queryClient";

const fetchFolderInstructions = vi.fn<(...args: unknown[]) => unknown>();

vi.mock("@/shared/api/folderInstructions", async (importOriginal) => ({
  ...(await importOriginal<typeof FolderInstructionsApi>()),
  fetchFolderInstructions: (...args: unknown[]) => fetchFolderInstructions(...args),
}));

const FOLDER = "C:\\datasets\\sample\\portraits";

const NO_FILE = instructionFile();

function rulesResponse(rules: Partial<InstructionFileResponse> = {}): FolderInstructionsResponse {
  return {
    sysprompt: NO_FILE,
    caption_rules: instructionFile(rules, ".captionrules"),
    caption_rules_template: "",
  };
}

function renderDialog() {
  const onConfirm = vi.fn<() => void>();
  const onCancel = vi.fn<() => void>();
  renderWithQueryClient(
    <CheckCaptionRulesDialog
      scope={{ itemCount: 12, folderLabel: "portraits", kind: "folder" as const }}
      folderPath={FOLDER}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />,
  );
  return { onConfirm, onCancel };
}

function footer() {
  return screen.getByRole("dialog").querySelector("footer") as HTMLElement;
}

describe("CheckCaptionRulesDialog", () => {
  beforeEach(() => {
    fetchFolderInstructions.mockReset();
  });

  it("cannot start with invalid rules even when the file contains text", async () => {
    const rules = instructionFile({ has_file: true, text: "unknown: value" }, ".captionrules");
    rules.state = { ...rules.state, status: "invalid", message: "unknown setting" };
    fetchFolderInstructions.mockResolvedValue(rulesResponse(rules));
    renderDialog();
    expect(await screen.findByRole("alert")).toHaveTextContent("unknown setting");
    expect(screen.getByRole("button", { name: "Lint captions" })).toBeDisabled();
  });

  it("names the folder's own rule file above the notes and starts the check", async () => {
    const user = userEvent.setup();
    fetchFolderInstructions.mockResolvedValue(
      rulesResponse({ has_file: true, text: "trigger: x\n" }),
    );
    const { onConfirm } = renderDialog();

    expect(await screen.findByText(".captionrules")).toBeInTheDocument();
    expect(document.querySelector(".dialog-facts")).toHaveTextContent("Uses .captionrules");
    expect(within(footer()).queryByText(".captionrules")).not.toBeInTheDocument();
    expect(fetchFolderInstructions).toHaveBeenCalledWith(FOLDER, expect.anything());
    await user.click(screen.getByRole("button", { name: "Lint captions" }));

    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("cannot start without rules and names no file", async () => {
    fetchFolderInstructions.mockResolvedValue(rulesResponse());
    const { onConfirm } = renderDialog();

    expect(await screen.findByText(/applies to this folder yet/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Lint captions" })).toBeDisabled();
    expect(screen.queryByText(/^Uses/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Edit/ })).not.toBeInTheDocument();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
