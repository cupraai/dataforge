import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import { HOME_PATH, mediaItem } from "@/test/fixtures";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithProviders } from "@/test/renderWithProviders";
import { FolderInstructionsView } from "./FolderInstructionsView";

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
});
