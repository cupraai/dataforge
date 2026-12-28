import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { HOME_PATH, type MediaItemOverrides } from "@/test/fixtures";
import { makeItem } from "@/test/galleryItemDialog";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithProviders } from "@/test/renderWithProviders";
import * as captionsApi from "@/entities/caption/api/captions";
import {
  DEFAULT_EDITOR_OPTIONS,
  EditorOptionsContext,
  type EditorOptions,
} from "@/entities/preferences/editorPreferences";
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
    description: item.caption.description ?? null,
    has_description: item.caption.has_description,
    has_caption_file: item.caption.has_caption_file,
    caption_status: item.caption.status,
    caption_revision: item.caption.revision ?? null,
    caption_read_error: null,
    caption_extension: item.caption.extension ?? null,
    caption_file: "",
    issue_fixes: [],
    rule_findings: [],
    has_issue_file: false,
  };
}

async function renderCaption(
  description: string,
  overrides: MediaItemOverrides = {},
  options: Partial<EditorOptions> = {},
) {
  const item = makeItem("lighthouse.png", {
    ...overrides,
    caption: { description, revision: "r1", ...overrides.caption },
  });
  vi.spyOn(captionsApi, "fetchCaption").mockResolvedValue(captionResponse(item));
  const saveCaption = vi
    .spyOn(captionsApi, "saveCaption")
    .mockImplementation(async (_path, text) => ({
      ...captionResponse(item),
      description: text,
      caption_revision: "r2",
    }));
  renderWithProviders(
    <EditorOptionsContext value={{ ...DEFAULT_EDITOR_OPTIONS, ...options }}>
      <GalleryItemDialog
        items={[item]}
        index={0}
        onClose={vi.fn<() => void>()}
        onPrevious={vi.fn<() => void>()}
        onNext={vi.fn<() => void>()}
        onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
      />
    </EditorOptionsContext>,
  );
  const dialog = await screen.findByRole("dialog", { name: "Viewing lighthouse.png" });
  const editor = within(dialog).getByRole("textbox", { name: "Caption for lighthouse.png" });
  await waitFor(() => expect(editor).toHaveValue(description));
  return { dialog, editor, saveCaption };
}

const BOXED_CAPTION =
  '{"high_level_description": "A lighthouse.", "compositional_deconstruction": ' +
  '{"background": "", "elements": [{"type": "obj", "bbox": [100, 200, 600, 400], ' +
  '"desc": "Lighthouse"}, {"type": "obj", "desc": "Gulls"}]}}';

describe("GalleryItemDialog JSON captions", () => {
  beforeEach(() => {
    installMockBackend();
  });

  it("shows where the JSON breaks and still saves it", async () => {
    const user = userEvent.setup();
    const { dialog, editor, saveCaption } = await renderCaption('{"a": 1}', {
      caption: { extension: ".json" },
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

  it("draws an Ideogram caption's boxes over the image", async () => {
    const { dialog } = await renderCaption(BOXED_CAPTION, { caption: { extension: ".json" } });

    const boxes = dialog.querySelectorAll<HTMLElement>(".ideogram-boxes__box");
    expect(boxes).toHaveLength(1);
    expect(boxes[0]).toHaveTextContent(/^1$/);
    expect(boxes[0].style).toMatchObject({ top: "10%", left: "20%", width: "20%", height: "50%" });
    // The choice lives in Settings, not beside the caption.
    expect(within(dialog).queryByRole("checkbox", { name: "Show bounding boxes" })).toBeNull();
  });

  it("draws no boxes while the editor setting is off", async () => {
    const { dialog } = await renderCaption(
      BOXED_CAPTION,
      { caption: { extension: ".json" } },
      { showIdeogramBoxes: false },
    );

    expect(dialog.querySelector(".ideogram-boxes")).toBeNull();
  });
});
