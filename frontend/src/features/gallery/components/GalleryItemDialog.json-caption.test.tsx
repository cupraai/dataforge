import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { HOME_PATH } from "@/test/fixtures";
import { makeItem } from "@/test/galleryItemDialog";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithProviders } from "@/test/renderWithProviders";
import * as captionsApi from "@/features/gallery/api/captions";
import { GalleryItemDialog } from "./GalleryItemDialog";
import type { CaptionSaveResponse, GalleryItem } from "@/shared/types";

vi.mock("@/shared/lib/defer", () => ({
  deferNonCriticalWork: (callback: () => void) => {
    callback();
    return () => {};
  },
}));

function captionResponse(item: GalleryItem): CaptionSaveResponse {
  return {
    description: item.description,
    has_description: item.has_description,
    has_caption_file: item.has_caption_file,
    caption_status: item.caption_status,
    caption_revision: item.caption_revision ?? null,
    caption_read_error: null,
    caption_extension: item.caption_extension ?? null,
    caption_file: "",
    issue_fixes: [],
    rule_findings: [],
    has_issue_file: false,
  };
}

async function renderCaption(description: string, overrides: Partial<GalleryItem> = {}) {
  const item = makeItem("lighthouse.png", { description, caption_revision: "r1", ...overrides });
  vi.spyOn(captionsApi, "fetchCaption").mockResolvedValue(captionResponse(item));
  const saveCaption = vi
    .spyOn(captionsApi, "saveCaption")
    .mockImplementation(async (_path, text) => ({
      ...captionResponse(item),
      description: text,
      caption_revision: "r2",
    }));
  renderWithProviders(
    <GalleryItemDialog
      items={[item]}
      index={0}
      onClose={vi.fn<() => void>()}
      onPrevious={vi.fn<() => void>()}
      onNext={vi.fn<() => void>()}
      onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
    />,
  );
  const dialog = await screen.findByRole("dialog", { name: "Viewing lighthouse.png" });
  const editor = within(dialog).getByRole("textbox", { name: "Caption for lighthouse.png" });
  await waitFor(() => expect(editor).toHaveValue(description));
  return { dialog, editor, saveCaption };
}

describe("GalleryItemDialog JSON captions", () => {
  beforeEach(() => {
    installMockBackend();
  });

  it("shows where the JSON breaks and still saves it", async () => {
    const user = userEvent.setup();
    const { dialog, editor, saveCaption } = await renderCaption('{"a": 1}', {
      caption_extension: ".json",
    });
    expect(within(dialog).queryByText(/Invalid JSON/)).not.toBeInTheDocument();

    await user.clear(editor);
    await user.type(editor, '{{"a": 1 "b"');

    expect(
      within(dialog).getByText(
        "Invalid JSON: Expected ',' or '}' after property value at line 1, column 9",
      ),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(saveCaption).toHaveBeenLastCalledWith(
        `${HOME_PATH}\\lighthouse.png`,
        '{"a": 1 "b"',
        expect.anything(),
      ),
    );
  });

  it("checks a text caption that opens with a brace as JSON", async () => {
    const { dialog } = await renderCaption('{"a": 1 "b": 2}', { caption_extension: ".txt" });

    expect(within(dialog).getByText(/^Invalid JSON: /)).toBeInTheDocument();
  });

  it("checks anything in a .json sidecar as JSON", async () => {
    const { dialog } = await renderCaption("A lighthouse at dusk", { caption_extension: ".json" });

    expect(within(dialog).getByText(/^Invalid JSON: /)).toBeInTheDocument();
  });

  it("names what an Ideogram caption lacks", async () => {
    const { dialog } = await renderCaption('{"high_level_description": "A lighthouse at dusk."}', {
      caption_extension: ".json",
    });

    expect(
      within(dialog).getByText("Ideogram: Missing compositional_deconstruction"),
    ).toBeInTheDocument();
  });

  it("says nothing about a complete Ideogram caption", async () => {
    const { dialog } = await renderCaption(
      '{"high_level_description": "A lighthouse.", ' +
        '"compositional_deconstruction": {"background": "", "elements": []}}',
      { caption_extension: ".json" },
    );

    expect(within(dialog).queryByText(/^Ideogram: /)).not.toBeInTheDocument();
  });

  it("draws an Ideogram caption's boxes over the image until they are turned off", async () => {
    const user = userEvent.setup();
    const { dialog } = await renderCaption(
      '{"high_level_description": "A lighthouse.", "compositional_deconstruction": ' +
        '{"background": "", "elements": [{"type": "obj", "bbox": [100, 200, 600, 400], ' +
        '"desc": "Lighthouse"}, {"type": "obj", "desc": "Gulls"}]}}',
      { caption_extension: ".json" },
    );
    const toggle = within(dialog).getByRole("checkbox", { name: "Show bounding boxes" });

    expect(toggle).toBeChecked();
    const boxes = dialog.querySelectorAll<HTMLElement>(".ideogram-boxes__box");
    expect(boxes).toHaveLength(1);
    expect(boxes[0]).toHaveTextContent(/^1$/);
    expect(boxes[0].style).toMatchObject({ top: "10%", left: "20%", width: "20%", height: "50%" });

    await user.click(toggle);

    expect(toggle).not.toBeChecked();
    expect(dialog.querySelector(".ideogram-boxes")).toBeNull();
  });

  it("offers no box toggle for a caption without boxes", async () => {
    const { dialog } = await renderCaption(
      '{"high_level_description": "A lighthouse.", ' +
        '"compositional_deconstruction": {"background": "", "elements": []}}',
      { caption_extension: ".json" },
    );

    expect(within(dialog).queryByRole("checkbox", { name: "Show bounding boxes" })).toBeNull();
    expect(dialog.querySelector(".ideogram-boxes")).toBeNull();
  });

  it("leaves a prose caption unchecked", async () => {
    const { dialog } = await renderCaption("[style] A lighthouse at dusk", {
      caption_extension: ".txt",
    });

    expect(within(dialog).queryByText(/Invalid JSON/)).not.toBeInTheDocument();
  });
});
