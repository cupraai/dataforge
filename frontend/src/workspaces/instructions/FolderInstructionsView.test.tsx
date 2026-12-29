import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import * as folderInstructionsApi from "@/entities/caption/folderInstructions";
import { ApiError } from "@/shared/api/http";
import { HOME_PATH, mediaItem } from "@/test/fixtures";
import { instructionFile } from "@/test/instructionFixtures";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithProviders } from "@/test/renderWithProviders";
import { FolderInstructionsView } from "./FolderInstructionsView";

afterEach(() => {
  vi.restoreAllMocks();
});

async function renderCaptionRules(rulesText: string) {
  const items = [
    mediaItem("short.png", HOME_PATH, {
      caption: {
        description: "Sunset",
        has_description: true,
        has_caption_file: true,
        status: "text",
      },
    }),
    mediaItem("long.png", HOME_PATH, {
      caption: {
        description: "Golden sunset over calm ocean water",
        has_description: true,
        has_caption_file: true,
        status: "text",
      },
    }),
  ];
  installMockBackend();
  const user = userEvent.setup();
  const view = renderWithProviders(
    <FolderInstructionsView
      folderPath={HOME_PATH}
      items={items}
      doc="caption_rules"
      onDocChange={vi.fn<() => void>()}
      onSaved={vi.fn<() => void>()}
      onRequestJob={vi.fn<() => void>()}
    />,
  );
  await user.click(await screen.findByRole("button", { name: "Create instructions" }));
  const editor = await screen.findByRole("textbox", { name: "Caption rules" });
  await user.type(editor, rulesText);
  return view;
}

describe("FolderInstructionsView", () => {
  it("uses singular word labels for 1-word limits and plural for other counts", async () => {
    const singular = await renderCaptionRules("words:\n  min: 1\n  max: 1\n");
    expect(screen.getByText("fewer than 1 word")).toBeInTheDocument();
    expect(screen.getByText("more than 1 word")).toBeInTheDocument();
    expect(screen.queryByText("fewer than 1 words")).not.toBeInTheDocument();
    expect(screen.queryByText("more than 1 words")).not.toBeInTheDocument();
    singular.unmount();

    await renderCaptionRules("words:\n  min: 8\n  max: 120\n");
    expect(screen.getByText("fewer than 8 words")).toBeInTheDocument();
    expect(screen.getByText("more than 120 words")).toBeInTheDocument();
  });

  it("never shows Valid Markdown or Valid YAML when instructions fail to load", async () => {
    installMockBackend();
    vi.spyOn(folderInstructionsApi, "fetchFolderInstructions").mockRejectedValue(
      new ApiError(404, "Folder not found", "folder_not_found"),
    );

    renderWithProviders(
      <FolderInstructionsView
        folderPath="C:\\Missing"
        items={[]}
        doc="sysprompt"
        onDocChange={vi.fn<() => void>()}
        onSaved={vi.fn<() => void>()}
        onRequestJob={vi.fn<() => void>()}
      />,
    );

    await waitFor(() => {
      expect(screen.getAllByText(/Could not load the folder instructions/i).length).toBeGreaterThan(
        0,
      );
    });
    expect(screen.queryByText("Valid Markdown")).not.toBeInTheDocument();
    expect(screen.queryByText("Valid YAML")).not.toBeInTheDocument();
    expect(screen.getByText(/Could not load \.sysprompt/i)).toBeInTheDocument();
  });

  it("warns instead of showing Valid Markdown for an invalid unsaved sysprompt draft", async () => {
    installMockBackend();
    const user = userEvent.setup();
    renderWithProviders(
      <FolderInstructionsView
        folderPath={HOME_PATH}
        items={[]}
        doc="sysprompt"
        onDocChange={vi.fn<() => void>()}
        onSaved={vi.fn<() => void>()}
        onRequestJob={vi.fn<() => void>()}
      />,
    );

    // Saved valid .sysprompt shows green Valid Markdown once loaded.
    const editor = await screen.findByRole("textbox", { name: "System prompt" });
    expect(screen.getByText("Valid Markdown")).toBeInTheDocument();

    // Replacing with prose lacking a # heading removes Valid Markdown and shows the heading warning.
    await user.clear(editor);
    await user.type(editor, "Describe the subject without a heading.");

    expect(screen.queryByText("Valid Markdown")).not.toBeInTheDocument();
    expect(screen.getByText(/must start with a non-empty # heading/i)).toBeInTheDocument();

    // Restoring a valid # heading clears the warning and shows Valid Markdown.
    await user.clear(editor);
    await user.type(editor, "# Caption instructions\n\nDescribe the subject.");
    expect(screen.getByText("Valid Markdown")).toBeInTheDocument();
  });

  it("never shows Valid YAML for invalid or unvalidated unsaved caption rules drafts, while keeping saved valid rules green", async () => {
    installMockBackend();
    vi.spyOn(folderInstructionsApi, "fetchFolderInstructions").mockResolvedValue({
      sysprompt: instructionFile(
        { text: "# Valid prompt\n", has_file: true },
        ".sysprompt",
        HOME_PATH,
      ),
      caption_rules: instructionFile(
        { text: "words:\n  min: 8\n", has_file: true },
        ".captionrules",
        HOME_PATH,
      ),
      caption_rules_template: "words:\n  min: 8\n",
    });

    const user = userEvent.setup();
    renderWithProviders(
      <FolderInstructionsView
        folderPath={HOME_PATH}
        items={[]}
        doc="caption_rules"
        onDocChange={vi.fn<() => void>()}
        onSaved={vi.fn<() => void>()}
        onRequestJob={vi.fn<() => void>()}
      />,
    );

    // Valid saved .captionrules shows green Valid YAML once loaded.
    const editor = await screen.findByRole("textbox", { name: "Caption rules" });
    expect(screen.getByText("Valid YAML")).toBeInTheDocument();

    // Invalid YAML syntax shows warning and never green Valid YAML.
    await user.clear(editor);
    await user.type(editor, "words: [[unclosed");
    expect(screen.queryByText("Valid YAML")).not.toBeInTheDocument();
    expect(screen.getByText(/Not valid YAML/i)).toBeInTheDocument();

    // Syntactically plausible YAML with unverified schema shows honest unsaved state, not Valid YAML.
    await user.clear(editor);
    await user.type(editor, "unknown_key: 1\n");
    expect(screen.queryByText("Valid YAML")).not.toBeInTheDocument();
    expect(screen.getByText(/Unsaved changes/i)).toBeInTheDocument();
  });

  it("keeps invalid status when an edited draft returns to an invalid saved file", async () => {
    installMockBackend();
    vi.spyOn(folderInstructionsApi, "fetchFolderInstructions").mockResolvedValue({
      sysprompt: instructionFile(
        {
          text: "No heading here",
          has_file: true,
          state: {
            origin: "local",
            status: "invalid",
            source_path: `${HOME_PATH}\\.sysprompt`,
            relative_path: ".sysprompt",
            text: "No heading here",
            message: "The system prompt must start with a non-empty # heading.",
          },
        },
        ".sysprompt",
        HOME_PATH,
      ),
      caption_rules: instructionFile(
        {
          text: "unknown_key: 1\n",
          has_file: true,
          state: {
            origin: "local",
            status: "invalid",
            source_path: `${HOME_PATH}\\.captionrules`,
            relative_path: ".captionrules",
            text: "unknown_key: 1\n",
            message: "unknown_key: unknown setting",
          },
        },
        ".captionrules",
        HOME_PATH,
      ),
      caption_rules_template: "words:\n  min: 8\n",
    });

    const user = userEvent.setup();
    renderWithProviders(
      <FolderInstructionsView
        folderPath={HOME_PATH}
        items={[]}
        doc="caption_rules"
        onDocChange={vi.fn<() => void>()}
        onSaved={vi.fn<() => void>()}
        onRequestJob={vi.fn<() => void>()}
      />,
    );

    const editor = await screen.findByRole("textbox", { name: "Caption rules" });
    expect(editor).toHaveAttribute("aria-invalid", "true");
    expect(screen.getAllByText("unknown_key: unknown setting").length).toBeGreaterThan(0);

    // Edit the draft, then backspace back to the exact saved invalid text on disk.
    await user.type(editor, "x");
    await user.keyboard("{Backspace}");

    expect(editor).toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByText("Valid YAML")).not.toBeInTheDocument();
    expect(screen.getAllByText("unknown_key: unknown setting").length).toBeGreaterThan(0);
  });
});
