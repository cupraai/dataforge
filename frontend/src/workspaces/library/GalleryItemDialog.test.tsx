import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import focusCss from "@/styles/base/_focus.scss?inline";
import galleryItemDialogCss from "@/styles/components/_gallery-item-dialog.scss?inline";
import { HOME_PATH, homeFolder } from "@/test/fixtures";
import { suppressesFocusRing } from "@/test/focusRing";
import { makeItem } from "@/test/galleryItemDialog";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithProviders } from "@/test/renderWithProviders";
import { ApiError } from "@/shared/api/http";
import { formatModifiedAt } from "@/shared/lib/format";
import * as useCopyFeedbackModule from "@/shared/hooks/useCopyFeedback";
import * as captionsApi from "@/entities/caption/api/captions";
import * as mediaApi from "@/entities/asset/api/media";
import { VideoEditorContext } from "@/entities/project/VideoEditorContext";
import { GalleryItemDialog } from "./GalleryItemDialog";
import type {
  deleteMedia,
  previewMediaTransfer,
  transferSelectedMedia,
} from "@/entities/asset/api/media";
import type { encodeVideoFrame, seekVideoTo } from "@/features/viewer/videoFrameEncode";
import type { importFiles, previewFileImport } from "@/entities/folder/api/files";
import type { CaptionSaveResponse, GalleryItem } from "@/shared/types";

vi.mock("@/shared/lib/defer", () => ({
  deferNonCriticalWork: (callback: () => void) => {
    callback();
    return () => {};
  },
}));

vi.mock("@/entities/asset/api/media", async (importOriginal) => {
  const actual = await importOriginal<typeof mediaApi>();
  return {
    ...actual,
    deleteMedia: vi.fn<typeof deleteMedia>(actual.deleteMedia),
    previewMediaTransfer: vi.fn<typeof previewMediaTransfer>(),
    transferSelectedMedia: vi.fn<typeof transferSelectedMedia>(),
  };
});

// jsdom has no video decoder or 2D canvas, hence these mocked modules.
vi.mock("@/features/viewer/videoFrameEncode", () => ({
  seekVideoTo: vi.fn<typeof seekVideoTo>(),
  encodeVideoFrame: vi.fn<typeof encodeVideoFrame>(),
}));

vi.mock("@/entities/folder/api/files", () => ({
  importFiles: vi.fn<typeof importFiles>(),
  previewFileImport: vi.fn<typeof previewFileImport>(),
}));

const deleteMediaMock = vi.mocked(mediaApi.deleteMedia);
const previewMediaTransferMock = vi.mocked(mediaApi.previewMediaTransfer);
const transferSelectedMediaMock = vi.mocked(mediaApi.transferSelectedMedia);

describe("GalleryItemDialog", () => {
  beforeEach(() => {
    installMockBackend();
    deleteMediaMock.mockClear();
    previewMediaTransferMock.mockReset();
    transferSelectedMediaMock.mockReset();
  });

  it("leaves frame timing out of the meta strip", async () => {
    renderWithProviders(
      <GalleryItemDialog
        items={[makeItem("clip.mp4", { file: { media_type: "video" } })]}
        index={0}
        onClose={vi.fn<() => void>()}
        onPrevious={vi.fn<() => void>()}
        onNext={vi.fn<() => void>()}
        onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
      />,
    );

    const dialog = await screen.findByRole("dialog", { name: "Viewing clip.mp4" });
    expect(within(dialog).queryByText("fps")).not.toBeInTheDocument();
    expect(within(dialog).queryByText("Frames")).not.toBeInTheDocument();
  });

  it("opens the workflow prompts from the ComfyUI badge", async () => {
    const user = userEvent.setup();
    vi.spyOn(captionsApi, "fetchComfyWorkflow").mockResolvedValue({ has_workflow: true });
    vi.spyOn(captionsApi, "fetchComfyWorkflowPrompts").mockResolvedValue({
      has_workflow: true,
      matched_node_id: "7",
      orphan_prompts: [],
      has_editor_workflow: false,
      matched_by: [],
      branches: [
        {
          node_id: "7",
          class_type: "SaveImage",
          label: "Text to Image",
          filename_prefix: "sunset",
          is_preview: false,
          matches_filename: true,
          mismatches: [],
          prompts: [
            {
              role: "positive",
              text: "a mountain lake at sunrise",
              node_id: "3",
              node_title: "Positive Prompt",
              input_name: "positive",
            },
          ],
          parameters: [],
          loras: [],
          stages: [],
          shared: [],
          map: [],
        },
      ],
    });

    renderWithProviders(
      <GalleryItemDialog
        items={[makeItem("sunset.png")]}
        index={0}
        onClose={vi.fn<() => void>()}
        onPrevious={vi.fn<() => void>()}
        onNext={vi.fn<() => void>()}
        onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Show workflow" }));

    const prompts = await screen.findByRole("dialog", { name: "ComfyUI workflow" });
    expect(within(prompts).getByText("a mountain lake at sunrise")).toBeInTheDocument();

    // The footer button; the header has its own Close.
    await user.click(within(prompts).getAllByRole("button", { name: "Close" }).at(-1)!);
    expect(screen.queryByRole("dialog", { name: "ComfyUI workflow" })).not.toBeInTheDocument();
  });

  it("shows modified date, file size, and aspect ratio in media details", async () => {
    renderWithProviders(
      <GalleryItemDialog
        items={[makeItem("sunset.png", { file: { size: 2.5 * 1024 * 1024 } })]}
        index={0}
        onClose={vi.fn<() => void>()}
        onPrevious={vi.fn<() => void>()}
        onNext={vi.fn<() => void>()}
        onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
      />,
    );

    const dialog = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
    const meta = within(dialog).getByLabelText("Media details");
    const modifiedLabel = formatModifiedAt("2026-03-15T14:30:00.000Z");

    expect(modifiedLabel).not.toBeNull();
    expect(within(meta).getByText("Modified")).toBeInTheDocument();
    expect(within(meta).getByText(modifiedLabel!)).toBeInTheDocument();
    expect(within(meta).getByText("File size")).toBeInTheDocument();
    expect(within(meta).getByText("2.5 MB")).toBeInTheDocument();
    expect(within(meta).getByText("Aspect ratio")).toBeInTheDocument();
    expect(within(meta).getByText("16:9")).toBeInTheDocument();
  });

  it("reports the caption in estimated tokens beside the caption label", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <GalleryItemDialog
        items={[makeItem("sunset.png")]}
        index={0}
        onClose={vi.fn<() => void>()}
        onPrevious={vi.fn<() => void>()}
        onNext={vi.fn<() => void>()}
        onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
      />,
    );

    const dialog = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
    const meta = within(dialog).getByLabelText("Media details");
    const footer = dialog.querySelector(".gallery-item-dialog__caption-foot") as HTMLElement;

    expect(within(footer).getByText("~7 tokens")).toBeInTheDocument();
    expect(within(footer).getByText("5 words")).toBeInTheDocument();
    expect(meta).not.toHaveTextContent("tokens");
    expect(dialog).not.toHaveTextContent("Characters");

    const captionInput = await screen.findByLabelText("Caption for sunset.png");
    await user.clear(captionInput);
    await user.type(captionInput, "Short");

    await waitFor(() => {
      expect(within(footer).getByText("~2 tokens")).toBeInTheDocument();
    });
  });

  it("copies the caption without re-fetch loops", async () => {
    const user = userEvent.setup();
    const fetchCaption = vi.spyOn(captionsApi, "fetchCaption");
    const onCaptionSaved = vi.fn<(path: string, update: CaptionSaveResponse) => void>();
    const copyText = vi
      .fn<(text: string | Promise<string>) => Promise<boolean>>()
      .mockResolvedValue(true);

    vi.spyOn(useCopyFeedbackModule, "useCopyFeedback").mockReturnValue({
      copyState: "idle",
      copyLabel: "Copy",
      copyText,
    });

    renderWithProviders(
      <GalleryItemDialog
        items={[makeItem("sunset.png")]}
        index={0}
        onClose={vi.fn<() => void>()}
        onPrevious={vi.fn<() => void>()}
        onNext={vi.fn<() => void>()}
        onCaptionSaved={onCaptionSaved}
      />,
    );

    const dialog = await screen.findByRole("dialog", { name: "Viewing sunset.png" });

    await waitFor(() => {
      expect(fetchCaption).toHaveBeenCalledTimes(1);
    });

    const copyButton = within(dialog).getByRole("button", { name: "Copy" });
    expect(copyButton).not.toBeDisabled();

    await user.click(copyButton);

    expect(copyText).toHaveBeenCalledWith("Golden hour over the lake");
    expect(fetchCaption).toHaveBeenCalledTimes(1);
    expect(onCaptionSaved).not.toHaveBeenCalled();
  });

  it("deletes the file after confirmation", async () => {
    const user = userEvent.setup();
    const onDeleted = vi.fn<(path: string) => void>();
    const items = [
      makeItem("sunset.png"),
      makeItem("beach.jpg", { file: { name: "beach.jpg", path: `${HOME_PATH}\\beach.jpg` } }),
    ];

    renderWithProviders(
      <GalleryItemDialog
        items={items}
        index={0}
        onClose={vi.fn<() => void>()}
        onPrevious={vi.fn<() => void>()}
        onNext={vi.fn<() => void>()}
        onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
        onDeleted={onDeleted}
      />,
    );

    const dialog = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
    await user.click(within(dialog).getByRole("button", { name: "Delete sunset.png" }));

    const confirmDialog = await screen.findByRole("alertdialog", { name: "Delete 1 file?" });
    await user.click(within(confirmDialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(onDeleted).toHaveBeenCalledWith(`${HOME_PATH}\\sunset.png`);
    });
  });

  it("notifies when the file cannot be deleted", async () => {
    const user = userEvent.setup();
    const onDeleted = vi.fn<(path: string) => void>();
    deleteMediaMock.mockRejectedValueOnce(new Error("Permission denied"));

    renderWithProviders(
      <GalleryItemDialog
        items={[makeItem("sunset.png")]}
        index={0}
        onClose={vi.fn<() => void>()}
        onPrevious={vi.fn<() => void>()}
        onNext={vi.fn<() => void>()}
        onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
        onDeleted={onDeleted}
      />,
    );

    const dialog = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
    await user.click(within(dialog).getByRole("button", { name: "Delete sunset.png" }));

    const confirmDialog = await screen.findByRole("alertdialog", { name: "Delete 1 file?" });
    await user.click(within(confirmDialog).getByRole("button", { name: "Delete" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(onDeleted).not.toHaveBeenCalled();
    expect(
      await screen.findByText("Could not delete sunset.png: Permission denied"),
    ).toBeInTheDocument();
  });

  it("opens images in the image preview", async () => {
    const user = userEvent.setup();

    renderWithProviders(
      <GalleryItemDialog
        items={[makeItem("sunset.png")]}
        index={0}
        onClose={vi.fn<() => void>()}
        onPrevious={vi.fn<() => void>()}
        onNext={vi.fn<() => void>()}
        onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
      />,
    );

    const dialog = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
    await user.click(within(dialog).getByRole("button", { name: "Open in image preview" }));

    await waitFor(() => {
      expect(
        within(dialog).getByRole("button", { name: "Open in image preview" }),
      ).not.toBeDisabled();
    });
  });

  it("does not offer image preview for videos", async () => {
    renderWithProviders(
      <GalleryItemDialog
        items={[makeItem("clip.mp4", { file: { media_type: "video" } })]}
        index={0}
        onClose={vi.fn<() => void>()}
        onPrevious={vi.fn<() => void>()}
        onNext={vi.fn<() => void>()}
        onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
      />,
    );

    const dialog = await screen.findByRole("dialog", { name: "Viewing clip.mp4" });
    expect(
      within(dialog).queryByRole("button", { name: "Open in image preview" }),
    ).not.toBeInTheDocument();
  });

  it("plays audio in a player, with no image tools", async () => {
    renderWithProviders(
      <GalleryItemDialog
        items={[
          makeItem("voice.wav", { file: { media_type: "audio", width: null, height: null } }),
        ]}
        index={0}
        onClose={vi.fn<() => void>()}
        onPrevious={vi.fn<() => void>()}
        onNext={vi.fn<() => void>()}
        onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
        currentFolder={HOME_PATH}
      />,
    );

    const dialog = await screen.findByRole("dialog", { name: "Viewing voice.wav" });
    const audio = dialog.querySelector("audio")!;
    expect(audio.getAttribute("src")).toContain("/api/media?");
    expect(audio).toHaveAttribute("controls");
    // Paging through clips must not start sound on its own.
    expect(audio).not.toHaveAttribute("autoplay");
    expect(dialog.querySelector(".gallery-item-dialog__waveform")).not.toBeNull();
    expect(dialog.querySelector(".gallery-item-dialog__img")).toBeNull();
    expect(
      within(dialog).queryByRole("button", { name: "Open in image preview" }),
    ).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: /Save a frame/ })).not.toBeInTheDocument();
    // Its own editor instead: sound tools, not the image or video ones.
    expect(within(dialog).getByRole("button", { name: "Edit voice.wav" })).toBeInTheDocument();
  });

  it("navigates within the filtered item list only", async () => {
    const user = userEvent.setup();
    const onNext = vi.fn<() => void>();
    const items = [
      makeItem("sunset.png"),
      makeItem("beach.jpg", {
        caption: {
          description: null,
          has_description: false,
          has_caption_file: false,
          status: "none",
        },
      }),
    ];

    renderWithProviders(
      <GalleryItemDialog
        items={items}
        index={0}
        onClose={vi.fn<() => void>()}
        onPrevious={vi.fn<() => void>()}
        onNext={onNext}
        onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
      />,
    );

    const dialog = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
    expect(within(dialog).getByText("1 / 2")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Next item" }));
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it("steps back with Previous item", async () => {
    const user = userEvent.setup();
    const onPrevious = vi.fn<() => void>();

    renderWithProviders(
      <GalleryItemDialog
        items={[makeItem("sunset.png"), makeItem("beach.jpg")]}
        index={1}
        onClose={vi.fn<() => void>()}
        onPrevious={onPrevious}
        onNext={vi.fn<() => void>()}
        onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Previous item" }));
    expect(onPrevious).toHaveBeenCalledOnce();
  });

  describe("docked beside the gallery", () => {
    function renderDocked(onNext = vi.fn<() => void>()) {
      renderWithProviders(
        <GalleryItemDialog
          items={[makeItem("sunset.png"), makeItem("beach.jpg")]}
          index={0}
          onClose={vi.fn<() => void>()}
          onPrevious={vi.fn<() => void>()}
          onNext={onNext}
          onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
          focusView={false}
          onFocusViewChange={vi.fn<(focus: boolean) => void>()}
        />,
      );
      return onNext;
    }

    it("steps forward from the header", async () => {
      const user = userEvent.setup();
      const onNext = renderDocked();

      await user.click(await screen.findByRole("button", { name: "Next item" }));
      expect(onNext).toHaveBeenCalledOnce();
    });

    it("resizes the inspector by dragging its edge", async () => {
      renderDocked();
      const edge = await screen.findByRole("separator", { name: "Caption inspector width" });
      // Gives the dialog a right edge at 1200px, so a pointer at 800px means a 400px inspector.
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
        new DOMRect(0, 0, 1200, 800),
      );
      // jsdom has no pointer capture; the handlers only need it to be reported.
      edge.setPointerCapture = vi.fn<(pointerId: number) => void>();
      edge.hasPointerCapture = () => true;
      edge.releasePointerCapture = vi.fn<(pointerId: number) => void>();

      fireEvent.pointerDown(edge, { pointerId: 1 });
      fireEvent.pointerMove(edge, { pointerId: 1, clientX: 800 });
      fireEvent.pointerUp(edge, { pointerId: 1 });

      expect(edge.setPointerCapture).toHaveBeenCalledWith(1);
      expect(edge).toHaveAttribute("aria-valuenow", "400");
    });

    it("steps the inspector width with the arrow keys, remembers it, and stops at its limits", async () => {
      const user = userEvent.setup();
      renderDocked();
      const edge = await screen.findByRole("separator", { name: "Caption inspector width" });
      expect(edge).toHaveAttribute("aria-valuenow", "376");

      edge.focus();
      await user.keyboard("{ArrowLeft}");
      expect(edge).toHaveAttribute("aria-valuenow", "396");
      expect(localStorage.getItem("workspace-inspector-width")).toBe("396");

      await user.keyboard("{ArrowLeft>8/}");
      expect(edge).toHaveAttribute("aria-valuenow", "520");
      await user.keyboard("{ArrowRight>12/}");
      expect(edge).toHaveAttribute("aria-valuenow", "320");
      expect(localStorage.getItem("workspace-inspector-width")).toBe("320");
    });

    it("opens at the inspector width it remembered", async () => {
      localStorage.setItem("workspace-inspector-width", "460");
      renderDocked();

      const panel = await screen.findByRole("complementary", { name: "Viewing sunset.png" });
      expect(
        within(panel).getByRole("separator", { name: "Caption inspector width" }),
      ).toHaveAttribute("aria-valuenow", "460");
      expect(panel).toHaveStyle({ "--inspector-width": "460px" });
    });

    it("keeps paging and the caption accessible as an overlay inspector on narrow screens", async () => {
      vi.stubGlobal("matchMedia", (query: string) => ({
        matches: 800 <= Number(/max-width:\s*(\d+)px/.exec(query)?.[1] ?? Infinity),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }));
      renderDocked();

      const panel = await screen.findByRole("complementary", { name: "Viewing sunset.png" });
      expect(within(panel).getByRole("button", { name: "Previous item" })).toBeInTheDocument();
      expect(within(panel).getByRole("button", { name: "Next item" })).toBeInTheDocument();
      expect(within(panel).getByText("1 / 2")).toBeInTheDocument();
      expect(
        within(panel).getByRole("textbox", { name: "Caption for sunset.png" }),
      ).toBeInTheDocument();
    });

    it("caps docked preview and caption editor height so caption footer and Next stay above the fold", async () => {
      renderDocked();
      const panel = await screen.findByRole("complementary", { name: "Viewing sunset.png" });

      expect(within(panel).getByText("5 words")).toBeInTheDocument();
      expect(within(panel).getByText("~7 tokens")).toBeInTheDocument();
      expect(within(panel).getByRole("button", { name: "Next" })).toBeInTheDocument();
      expect(within(panel).getByLabelText("Media details")).toBeInTheDocument();

      // Docked inspector overrides the 46vh caption cap and 18.75rem preview cap while preserving
      // Focus view's taller 60vh caption height.
      expect(galleryItemDialogCss).toMatch(
        /\.gallery-item-dialog--inline\s+\.code-editor\.gallery-item-dialog__caption-cm\s*\{[^}]*max-height:\s*clamp\(/,
      );
      expect(galleryItemDialogCss).toMatch(
        /\.gallery-item-dialog--inline\s+\.inspector__img[\s\S]*?max-height:\s*min\(/,
      );
      expect(galleryItemDialogCss).toMatch(
        /\.gallery-item-dialog--inline\s+\.inspector__body:has\(\.inspector__findings\)\s+\.code-editor\.gallery-item-dialog__caption-cm\s*\{[^}]*max-height:\s*clamp\(/,
      );
      expect(galleryItemDialogCss).toMatch(
        /\.gallery-item-dialog__focus-inspector\s+\.code-editor\.gallery-item-dialog__caption-cm\s*\{[^}]*max-height:\s*60vh/,
      );
    });

    it("omits the overlay backdrop on desktop docked inspector widths", async () => {
      renderDocked();
      await screen.findByRole("complementary", { name: "Viewing sunset.png" });
      expect(document.querySelector(".gallery-item-dialog__inline-backdrop")).toBeNull();
    });
  });

  it("does not navigate with arrow keys while a child overlay is open", async () => {
    const user = userEvent.setup();
    const onNext = vi.fn<() => void>();
    const onPrevious = vi.fn<() => void>();
    const items = [
      makeItem("sunset.png"),
      makeItem("beach.jpg", { file: { name: "beach.jpg", path: `${HOME_PATH}\\beach.jpg` } }),
    ];

    renderWithProviders(
      <GalleryItemDialog
        items={items}
        index={0}
        onClose={vi.fn<() => void>()}
        onPrevious={onPrevious}
        onNext={onNext}
        onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
      />,
    );

    const dialog = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
    await user.click(within(dialog).getByRole("button", { name: "Delete sunset.png" }));
    await screen.findByRole("alertdialog", { name: "Delete 1 file?" });

    await user.keyboard("{ArrowRight}");
    await user.keyboard("{ArrowLeft}");

    expect(onNext).not.toHaveBeenCalled();
    expect(onPrevious).not.toHaveBeenCalled();
  });

  describe("keyboard", () => {
    const twoItems = () => [
      makeItem("sunset.png"),
      makeItem("beach.jpg", { file: { name: "beach.jpg", path: `${HOME_PATH}\\beach.jpg` } }),
    ];

    function renderKeyboardDialog(overrides: Record<string, unknown> = {}) {
      const props = {
        items: twoItems(),
        index: 0,
        onClose: vi.fn<() => void>(),
        onPrevious: vi.fn<() => void>(),
        onNext: vi.fn<() => void>(),
        onGoTo: vi.fn<(index: number) => void>(),
        onCaptionSaved: vi.fn<(path: string, update: CaptionSaveResponse) => void>(),
        onDeleted: vi.fn<(path: string) => void>(),
        ...overrides,
      };
      const { rerender } = renderWithProviders(<GalleryItemDialog {...props} />);
      return {
        ...props,
        showIndex: (index: number) => rerender(<GalleryItemDialog {...props} index={index} />),
      };
    }

    describe("docked beside the gallery", () => {
      const docked = { focusView: false, onFocusViewChange: vi.fn<(focus: boolean) => void>() };

      function focusOutside(element: HTMLElement) {
        document.body.append(element);
        element.focus();
        return () => element.remove();
      }

      it("closes on Escape while focus is still on the card that opened it", async () => {
        const user = userEvent.setup();
        const cleanup = focusOutside(document.createElement("button"));
        const props = renderKeyboardDialog(docked);
        await screen.findByRole("complementary", { name: "Viewing sunset.png" });

        await user.keyboard("{Escape}");

        await waitFor(() => expect(props.onClose).toHaveBeenCalledTimes(1));
        cleanup();
      });

      it.each(["the Close button", "Escape on Close"])(
        "locks the panel while %s waits for the caption save, then closes once",
        async (close) => {
          const user = userEvent.setup();
          let release!: (saved: CaptionSaveResponse) => void;
          vi.spyOn(captionsApi, "saveCaption").mockReturnValue(
            new Promise((resolve) => {
              release = resolve;
            }),
          );
          const props = renderKeyboardDialog({
            ...docked,
            onRenamed: vi.fn<(path: string, renamedPath: string) => void>(),
          });
          const panel = await screen.findByRole("complementary", { name: "Viewing sunset.png" });
          const caption = within(panel).getByRole("textbox", { name: "Caption for sunset.png" });
          await waitFor(() => expect(caption).toHaveValue("Golden hour over the lake"));
          await user.click(caption);
          await user.keyboard(" at dusk");

          const closeButton = within(panel).getByRole("button", { name: "Close" });
          if (close === "the Close button") await user.click(closeButton);
          else {
            closeButton.focus();
            await user.keyboard("{Escape}");
          }

          await waitFor(() => expect(panel).toHaveAttribute("inert"));
          // Inert hides the panel from the accessibility tree, so the queries opt in to hidden.
          expect(
            within(panel).getByRole("button", { name: "Edit sunset.png", hidden: true }),
          ).toBeDisabled();
          expect(
            within(panel).getByRole("button", { name: "Rename sunset.png", hidden: true }),
          ).toBeDisabled();
          await user.keyboard("{Enter}{ArrowRight}");
          expect(props.onNext).not.toHaveBeenCalled();
          expect(props.onClose).not.toHaveBeenCalled();

          release({
            description: "Golden hour over the lake at dusk",
            has_description: true,
            has_caption_file: true,
            caption_status: "text",
            caption_file: `${HOME_PATH}\\sunset.txt`,
            issue_fixes: [],
            rule_findings: [],
            has_issue_file: false,
          });
          await waitFor(() => expect(props.onClose).toHaveBeenCalledTimes(1));
          expect(screen.queryByRole("dialog", { name: "Rename file" })).not.toBeInTheDocument();
          expect(
            screen.queryByRole("alertdialog", { name: "Discard changes?" }),
          ).not.toBeInTheDocument();
        },
      );

      it("leaves Escape to a text field outside the panel", async () => {
        const user = userEvent.setup();
        const cleanup = focusOutside(document.createElement("input"));
        const props = renderKeyboardDialog(docked);
        await screen.findByRole("complementary", { name: "Viewing sunset.png" });

        await user.keyboard("{Escape}");

        expect(props.onClose).not.toHaveBeenCalled();
        cleanup();
      });

      describe("as a narrow overlay (<= 979px)", () => {
        function stubNarrowViewport(width = 900) {
          vi.stubGlobal("matchMedia", (query: string) => ({
            matches: width <= Number(/max-width:\s*(\d+)px/.exec(query)?.[1] ?? Infinity),
            media: query,
            addEventListener: () => {},
            removeEventListener: () => {},
          }));
        }

        it("closes on Escape when focus is inside the narrow overlay Inspector", async () => {
          stubNarrowViewport();
          const user = userEvent.setup();
          const props = renderKeyboardDialog(docked);
          const panel = await screen.findByRole("complementary", { name: "Viewing sunset.png" });
          within(panel).getByRole("button", { name: "Close" }).focus();

          await user.keyboard("{Escape}");

          await waitFor(() => expect(props.onClose).toHaveBeenCalledTimes(1));
        });

        it("closes on Escape when focus is on a gallery card behind the narrow overlay", async () => {
          stubNarrowViewport();
          const user = userEvent.setup();
          const cleanup = focusOutside(document.createElement("button"));
          const props = renderKeyboardDialog(docked);
          await screen.findByRole("complementary", { name: "Viewing sunset.png" });

          await user.keyboard("{Escape}");

          await waitFor(() => expect(props.onClose).toHaveBeenCalledTimes(1));
          cleanup();
        });

        it("runs the dirty-caption leave guard on Escape in the narrow overlay", async () => {
          stubNarrowViewport();
          const user = userEvent.setup();
          vi.spyOn(captionsApi, "saveCaption").mockRejectedValueOnce(new Error("Save failed"));
          const props = renderKeyboardDialog(docked);
          const panel = await screen.findByRole("complementary", { name: "Viewing sunset.png" });
          const caption = within(panel).getByRole("textbox", { name: "Caption for sunset.png" });
          await waitFor(() => expect(caption).toHaveValue("Golden hour over the lake"));

          await user.click(caption);
          await user.keyboard(" at dusk");
          await user.keyboard("{Escape}");

          expect(
            await within(panel).findByRole("button", { name: "Retry and continue" }),
          ).toBeInTheDocument();
          expect(props.onClose).not.toHaveBeenCalled();
        });

        it("preserves nested Escape stacking in the narrow overlay", async () => {
          stubNarrowViewport();
          const user = userEvent.setup();
          installMockBackend({
            captionBackups: { [`${HOME_PATH}\\sunset.png`]: "A different caption" },
          });
          const onFocusViewChange = vi.fn<(focus: boolean) => void>();
          const props = renderKeyboardDialog({
            ...docked,
            onFocusViewChange,
            hasCaptionBackup: true,
          });
          const panel = await screen.findByRole("complementary", { name: "Viewing sunset.png" });

          // CodeMirror Find/Replace claims Escape via preventDefault before it reaches the window.
          const caption = within(panel).getByRole("textbox", { name: "Caption for sunset.png" });
          const handledEscape = new KeyboardEvent("keydown", {
            key: "Escape",
            bubbles: true,
            cancelable: true,
          });
          handledEscape.preventDefault();
          caption.dispatchEvent(handledEscape);
          expect(props.onClose).not.toHaveBeenCalled();

          // A child modal dialog (e.g. Delete confirm) consumes Escape without closing the panel.
          await user.click(within(panel).getByRole("button", { name: "Delete sunset.png" }));
          await screen.findByRole("alertdialog", { name: "Delete 1 file?" });
          await user.keyboard("{Escape}");
          await waitFor(() =>
            expect(screen.queryByRole("alertdialog", { name: "Delete 1 file?" })).toBeNull(),
          );
          expect(props.onClose).not.toHaveBeenCalled();

          // Backup comparison steps back to editing before Escape closes the narrow overlay.
          await user.click(
            await within(panel).findByRole("button", {
              name: "Compare the caption for sunset.png with its backup",
            }),
          );
          await user.keyboard("{Escape}");
          expect(
            within(panel).queryByRole("region", { name: /compared with its backup/ }),
          ).toBeNull();
          expect(props.onClose).not.toHaveBeenCalled();

          await user.keyboard("{Escape}");
          await waitFor(() => expect(props.onClose).toHaveBeenCalledTimes(1));
        });

        it("leaves Escape to a suspended parent overlay (e.g. Quick Actions or Settings)", async () => {
          stubNarrowViewport();
          const user = userEvent.setup();
          const props = renderKeyboardDialog({ ...docked, suspended: true });
          await screen.findByRole("complementary", { name: "Viewing sunset.png", hidden: true });

          await user.keyboard("{Escape}");

          expect(props.onClose).not.toHaveBeenCalled();
        });

        it("steps back from Focus view to the narrow overlay Inspector, then closes on Escape", async () => {
          stubNarrowViewport();
          const user = userEvent.setup();
          const onClose = vi.fn<() => void>();
          const onFocusViewChange = vi.fn<(focus: boolean) => void>();
          const items = twoItems();
          const baseProps = {
            items,
            index: 0,
            onClose,
            onPrevious: vi.fn<() => void>(),
            onNext: vi.fn<() => void>(),
            onCaptionSaved: vi.fn<(path: string, update: CaptionSaveResponse) => void>(),
            onFocusViewChange,
          };
          const { rerender } = renderWithProviders(<GalleryItemDialog {...baseProps} focusView />);
          await screen.findByRole("dialog", { name: "Viewing sunset.png" });

          await user.keyboard("{Escape}");
          expect(onFocusViewChange).toHaveBeenCalledExactlyOnceWith(false);
          expect(onClose).not.toHaveBeenCalled();

          rerender(<GalleryItemDialog {...baseProps} focusView={false} />);
          await screen.findByRole("complementary", { name: "Viewing sunset.png" });

          await user.keyboard("{Escape}");
          await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        });

        it("renders a dimmed backdrop and dismisses on backdrop click", async () => {
          stubNarrowViewport();
          const user = userEvent.setup();
          const props = renderKeyboardDialog(docked);
          await screen.findByRole("complementary", { name: "Viewing sunset.png" });

          const backdrop = document.querySelector<HTMLButtonElement>(
            ".gallery-item-dialog__inline-backdrop",
          );
          expect(backdrop).not.toBeNull();
          expect(galleryItemDialogCss).toMatch(
            /\.gallery-item-dialog__inline-backdrop[\s\S]*?background:\s*var\(--dialog-backdrop\)/,
          );

          await user.click(backdrop!);
          await waitFor(() => expect(props.onClose).toHaveBeenCalledTimes(1));
        });

        it("honors the dirty-caption leave guard when clicking the narrow overlay backdrop", async () => {
          stubNarrowViewport();
          const user = userEvent.setup();
          vi.spyOn(captionsApi, "saveCaption").mockRejectedValueOnce(new Error("Save failed"));
          const props = renderKeyboardDialog(docked);
          const panel = await screen.findByRole("complementary", { name: "Viewing sunset.png" });
          const caption = within(panel).getByRole("textbox", { name: "Caption for sunset.png" });
          await waitFor(() => expect(caption).toHaveValue("Golden hour over the lake"));

          await user.click(caption);
          await user.keyboard(" at dusk");
          const backdrop = document.querySelector<HTMLButtonElement>(
            ".gallery-item-dialog__inline-backdrop",
          )!;
          await user.click(backdrop);

          expect(
            await within(panel).findByRole("button", { name: "Retry and continue" }),
          ).toBeInTheDocument();
          expect(props.onClose).not.toHaveBeenCalled();
        });

        it("disables the narrow overlay backdrop while suspended by a covering dialog", async () => {
          stubNarrowViewport();
          const props = renderKeyboardDialog({ ...docked, suspended: true });
          await screen.findByRole("complementary", { name: "Viewing sunset.png", hidden: true });

          const backdrop = document.querySelector<HTMLButtonElement>(
            ".gallery-item-dialog__inline-backdrop",
          );
          expect(backdrop).toBeDisabled();
          expect(props.onClose).not.toHaveBeenCalled();
        });
      });
    });

    it("pages with the arrow keys", async () => {
      const user = userEvent.setup();
      const props = renderKeyboardDialog();
      await screen.findByRole("dialog", { name: "Viewing sunset.png" });

      await user.keyboard("{ArrowRight}{ArrowLeft}");

      expect(props.onNext).toHaveBeenCalledTimes(1);
      expect(props.onPrevious).toHaveBeenCalledTimes(1);
    });

    it("leaves a modified arrow to the browser", async () => {
      const user = userEvent.setup();
      const props = renderKeyboardDialog();
      await screen.findByRole("dialog", { name: "Viewing sunset.png" });

      await user.keyboard("{Alt>}{ArrowLeft}{/Alt}{Control>}{ArrowRight}{/Control}");

      expect(props.onPrevious).not.toHaveBeenCalled();
      expect(props.onNext).not.toHaveBeenCalled();
    });

    it("does not page on a key a control inside already handled", async () => {
      const props = renderKeyboardDialog();
      const dialog = await screen.findByRole("dialog", { name: "Viewing sunset.png" });

      // A focused mask surface nudges on the arrows and removes on Delete this way.
      for (const key of ["ArrowRight", "Delete"]) {
        const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
        event.preventDefault();
        dialog.dispatchEvent(event);
      }

      expect(props.onNext).not.toHaveBeenCalled();
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });

    it("jumps to the first and last item with Home and End", async () => {
      const user = userEvent.setup();
      const props = renderKeyboardDialog({ index: 1 });
      await screen.findByRole("dialog", { name: "Viewing beach.jpg" });

      await user.keyboard("{Home}");
      expect(props.onGoTo).toHaveBeenLastCalledWith(0);
      props.showIndex(0);

      await user.keyboard("{End}");
      expect(props.onGoTo).toHaveBeenLastCalledWith(1);
    });

    it("saves the caption and moves on with Ctrl+Enter from the editor", async () => {
      const user = userEvent.setup();
      const saveCaption = vi.spyOn(captionsApi, "saveCaption");
      const props = renderKeyboardDialog();

      const dialog = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
      const caption = within(dialog).getByRole("textbox", { name: "Caption for sunset.png" });
      await waitFor(() => expect(caption).toHaveValue("Golden hour over the lake"));
      await user.click(caption);
      await user.keyboard(" at dusk");
      await user.keyboard("{Control>}{Enter}{/Control}");

      expect(saveCaption).toHaveBeenCalledWith(
        `${HOME_PATH}\\sunset.png`,
        "Golden hour over the lake at dusk",
        { baseRevision: null },
      );
      expect(props.onNext).toHaveBeenCalledTimes(1);
    });

    it("shows how a caption that changed elsewhere differs before Reload or Overwrite", async () => {
      const user = userEvent.setup();
      vi.spyOn(captionsApi, "saveCaption").mockRejectedValue(
        new ApiError(409, "The caption changed since it was loaded", "caption_conflict"),
      );
      renderKeyboardDialog();

      const dialog = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
      const caption = within(dialog).getByRole("textbox", { name: "Caption for sunset.png" });
      await waitFor(() => expect(caption).toHaveValue("Golden hour over the lake"));
      await user.click(caption);
      await user.keyboard(" at dusk");
      await user.keyboard("{Control>}{Enter}{/Control}");

      const compare = await within(dialog).findByRole("region", {
        name: "Your caption compared with the file on disk for sunset.png",
      });
      expect(compare).toHaveTextContent("Only in yours");
      expect(compare).toHaveTextContent("dusk");
      expect(within(dialog).getByRole("button", { name: "Overwrite" })).toBeInTheDocument();
    });

    it("keeps typing in the next item's caption after Ctrl+Enter from the editor", async () => {
      const user = userEvent.setup();
      const props = renderKeyboardDialog();

      const dialog = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
      const caption = within(dialog).getByRole("textbox", { name: "Caption for sunset.png" });
      await waitFor(() => expect(caption).toHaveValue("Golden hour over the lake"));
      await user.click(caption);
      await user.keyboard("{Control>}{Enter}{/Control}");
      await waitFor(() => expect(props.onNext).toHaveBeenCalledTimes(1));
      props.showIndex(1);

      await waitFor(() =>
        expect(screen.getByRole("textbox", { name: "Caption for beach.jpg" })).toHaveFocus(),
      );
    });

    it("leaves focus alone when paging with the arrow keys", async () => {
      const user = userEvent.setup();
      const props = renderKeyboardDialog();
      await screen.findByRole("dialog", { name: "Viewing sunset.png" });

      await user.keyboard("{ArrowRight}");
      expect(props.onNext).toHaveBeenCalledTimes(1);
      props.showIndex(1);

      const next = await screen.findByRole("textbox", { name: "Caption for beach.jpg" });
      expect(next).not.toHaveFocus();
    });

    it("moves on with Ctrl+Enter that the caption editor has already claimed", async () => {
      const props = renderKeyboardDialog();

      const dialog = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
      const caption = within(dialog).getByRole("textbox", { name: "Caption for sunset.png" });
      // The real editor prevents the default so CodeMirror inserts no blank line.
      const event = new KeyboardEvent("keydown", {
        key: "Enter",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      event.preventDefault();
      caption.dispatchEvent(event);
      await waitFor(() => expect(props.onNext).toHaveBeenCalledTimes(1));
    });

    it("asks before deleting on the Delete key", async () => {
      const user = userEvent.setup();
      renderKeyboardDialog();
      await screen.findByRole("dialog", { name: "Viewing sunset.png" });

      await user.keyboard("{Delete}");

      expect(
        await screen.findByRole("alertdialog", { name: "Delete 1 file?" }),
      ).toBeInTheDocument();
      expect(deleteMediaMock).not.toHaveBeenCalled();
    });

    it("asks before deleting although the focus stayed on the gallery's card", async () => {
      const user = userEvent.setup();
      renderKeyboardDialog({ focusView: false, onFocusViewChange: vi.fn<() => void>() });
      await screen.findByRole("complementary", { name: "Viewing sunset.png" });
      act(() => (document.activeElement as HTMLElement | null)?.blur());

      await user.keyboard("{Delete}");

      expect(
        await screen.findByRole("alertdialog", { name: "Delete 1 file?" }),
      ).toBeInTheDocument();
    });

    it("leaves Delete to a selection in the gallery", async () => {
      const user = userEvent.setup();
      renderKeyboardDialog({
        focusView: false,
        onFocusViewChange: vi.fn<() => void>(),
        selecting: true,
      });
      await screen.findByRole("complementary", { name: "Viewing sunset.png" });
      act(() => (document.activeElement as HTMLElement | null)?.blur());

      await user.keyboard("{Delete}");

      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });

    it("steps back from Focus to the docked inspector on Escape", async () => {
      const user = userEvent.setup();
      const onFocusViewChange = vi.fn<(focus: boolean) => void>();
      const props = renderKeyboardDialog({ focusView: true, onFocusViewChange });
      await screen.findByRole("dialog", { name: "Viewing sunset.png" });

      await user.keyboard("{Escape}");

      expect(onFocusViewChange).toHaveBeenCalledExactlyOnceWith(false);
      expect(props.onClose).not.toHaveBeenCalled();
    });

    it("leaves Delete and Backspace to the caption editor", async () => {
      const user = userEvent.setup();
      renderKeyboardDialog();

      const dialog = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
      await user.click(within(dialog).getByRole("textbox", { name: "Caption for sunset.png" }));
      await user.keyboard("{Backspace}{Delete}");

      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });

    describe("review pass", () => {
      // sunset and beach are captioned; dune and reef are not, and reef has an issue.
      const reviewItems = () => [
        makeItem("sunset.png"),
        makeItem("dune.png", { caption: { description: null, has_description: false } }),
        makeItem("beach.jpg"),
        makeItem("reef.png", {
          caption: { description: null, has_description: false },
          review: { has_issue_file: true },
        }),
      ];

      it("jumps to the next and previous uncaptioned item with U and Shift+U", async () => {
        const user = userEvent.setup();
        const props = renderKeyboardDialog({ items: reviewItems(), index: 2 });
        await screen.findByRole("dialog", { name: "Viewing beach.jpg" });

        await user.keyboard("u");
        await waitFor(() => expect(props.onGoTo).toHaveBeenLastCalledWith(3));
        await user.keyboard("{Shift>}U{/Shift}");
        await waitFor(() => expect(props.onGoTo).toHaveBeenLastCalledWith(1));
      });

      it("jumps to the next item with an issue with I", async () => {
        const user = userEvent.setup();
        const props = renderKeyboardDialog({ items: reviewItems() });
        await screen.findByRole("dialog", { name: "Viewing sunset.png" });

        await user.keyboard("i");

        await waitFor(() => expect(props.onGoTo).toHaveBeenLastCalledWith(3));
      });

      it("says so when no other item matches", async () => {
        const user = userEvent.setup();
        const props = renderKeyboardDialog();
        await screen.findByRole("dialog", { name: "Viewing sunset.png" });

        await user.keyboard("u");

        expect(await screen.findByText("No other uncaptioned files.")).toBeInTheDocument();
        expect(props.onGoTo).not.toHaveBeenCalled();
      });

      it("leaves the letters to the caption editor", async () => {
        const user = userEvent.setup();
        const onToggleSelect = vi.fn<(path: string) => void>();
        const props = renderKeyboardDialog({ items: reviewItems(), onToggleSelect });

        const dialog = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
        const caption = within(dialog).getByRole("textbox", { name: "Caption for sunset.png" });
        await waitFor(() => expect(caption).toHaveValue("Golden hour over the lake"));
        await user.click(caption);
        await user.keyboard("uix");

        expect(caption).toHaveValue("Golden hour over the lakeuix");
        expect(props.onGoTo).not.toHaveBeenCalled();
        expect(onToggleSelect).not.toHaveBeenCalled();
      });

      it("advertises Ctrl+Shift+Enter on Next without caption so it works from the caption editor", async () => {
        renderKeyboardDialog({ items: reviewItems() });
        const dialog = await screen.findByRole("dialog", { name: "Viewing sunset.png" });

        expect(within(dialog).getByRole("button", { name: "Next" })).toHaveAttribute(
          "aria-keyshortcuts",
          "Control+Enter Meta+Enter",
        );
        expect(
          within(dialog).getByRole("button", { name: "Next without caption" }),
        ).toHaveAttribute("aria-keyshortcuts", "Control+Shift+Enter Meta+Shift+Enter");
      });

      it("saves and jumps to the next uncaptioned item with Ctrl+Shift+Enter", async () => {
        const user = userEvent.setup();
        const saveCaption = vi.spyOn(captionsApi, "saveCaption");
        const props = renderKeyboardDialog({ items: reviewItems() });

        const dialog = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
        const caption = within(dialog).getByRole("textbox", { name: "Caption for sunset.png" });
        await waitFor(() => expect(caption).toHaveValue("Golden hour over the lake"));
        await user.click(caption);
        await user.keyboard(" at dusk");
        await user.keyboard("{Control>}{Shift>}{Enter}{/Shift}{/Control}");

        expect(saveCaption).toHaveBeenCalledWith(
          `${HOME_PATH}\\sunset.png`,
          "Golden hour over the lake at dusk",
          { baseRevision: null },
        );
        await waitFor(() => expect(props.onGoTo).toHaveBeenLastCalledWith(1));
        expect(props.onNext).not.toHaveBeenCalled();

        props.showIndex(1);
        await waitFor(() =>
          expect(screen.getByRole("textbox", { name: "Caption for dune.png" })).toHaveFocus(),
        );
      });

      it("jumps to the next uncaptioned item with Ctrl+Shift+Enter already claimed by the editor", async () => {
        const props = renderKeyboardDialog({ items: reviewItems() });
        const dialog = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
        const caption = within(dialog).getByRole("textbox", { name: "Caption for sunset.png" });
        const event = new KeyboardEvent("keydown", {
          key: "Enter",
          ctrlKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        });
        event.preventDefault();
        caption.dispatchEvent(event);

        await waitFor(() => expect(props.onGoTo).toHaveBeenLastCalledWith(1));
        expect(props.onNext).not.toHaveBeenCalled();
      });

      it("saves when clicking Next without caption on the last uncaptioned file", async () => {
        const user = userEvent.setup();
        const saveCaption = vi.spyOn(captionsApi, "saveCaption");
        const props = renderKeyboardDialog();
        const dialog = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
        const caption = within(dialog).getByRole("textbox", { name: "Caption for sunset.png" });
        await waitFor(() => expect(caption).toHaveValue("Golden hour over the lake"));

        await user.click(caption);
        await user.keyboard(" at dusk");
        await user.click(within(dialog).getByRole("button", { name: "Next without caption" }));

        expect(saveCaption).toHaveBeenCalledWith(
          `${HOME_PATH}\\sunset.png`,
          "Golden hour over the lake at dusk",
          { baseRevision: null },
        );
        expect(await screen.findByText("No other uncaptioned files.")).toBeInTheDocument();
        expect(props.onGoTo).not.toHaveBeenCalled();
      });

      it("steps with Ctrl+Enter and Ctrl+Shift+Enter while docked and focused on a gallery card", async () => {
        const user = userEvent.setup();
        const props = renderKeyboardDialog({
          items: reviewItems(),
          focusView: false,
          onFocusViewChange: vi.fn<(focus: boolean) => void>(),
        });
        await screen.findByRole("complementary", { name: "Viewing sunset.png" });
        const card = document.createElement("button");
        document.body.append(card);
        card.focus();

        await user.keyboard("{Control>}{Shift>}{Enter}{/Shift}{/Control}");
        await waitFor(() => expect(props.onGoTo).toHaveBeenLastCalledWith(1));

        await user.keyboard("{Control>}{Enter}{/Control}");
        await waitFor(() => expect(props.onNext).toHaveBeenCalledTimes(1));

        card.remove();
      });

      it("toggles the item's selection with X and marks it selected", async () => {
        const user = userEvent.setup();
        const onToggleSelect = vi.fn<(path: string) => void>();
        renderKeyboardDialog({ onToggleSelect, selected: true });
        const dialog = await screen.findByRole("dialog", { name: "Viewing sunset.png" });

        await user.keyboard("x");

        expect(onToggleSelect).toHaveBeenCalledWith(`${HOME_PATH}\\sunset.png`);
        expect(within(dialog).getByText("Selected")).toBeInTheDocument();
      });
    });
  });

  it("drops a caption selection when moving to another item", async () => {
    const items = [
      makeItem("sunset.png"),
      makeItem("beach.jpg", { caption: { description: "A quiet shore" } }),
    ];

    // The caption is fetched, so the second item needs its text in the folder fixture too.
    installMockBackend({
      folderByPath: {
        [HOME_PATH]: {
          ...homeFolder,
          items: homeFolder.items.map((entry) =>
            entry.file.name === "beach.jpg"
              ? {
                  ...entry,
                  caption: {
                    ...entry.caption,
                    description: "A quiet shore",
                    has_description: true,
                    has_caption_file: true,
                    status: "text" as const,
                  },
                }
              : entry,
          ),
        },
      },
    });

    const { rerender } = renderWithProviders(
      <GalleryItemDialog
        items={items}
        index={0}
        onClose={vi.fn<() => void>()}
        onPrevious={vi.fn<() => void>()}
        onNext={vi.fn<() => void>()}
        onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
      />,
    );

    const dialog = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
    const caption = within(dialog).getByRole("textbox", { name: "Caption for sunset.png" });
    await waitFor(() => expect(caption).toHaveValue("Golden hour over the lake"));

    rerender(
      <GalleryItemDialog
        items={items}
        index={1}
        onClose={vi.fn<() => void>()}
        onPrevious={vi.fn<() => void>()}
        onNext={vi.fn<() => void>()}
        onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
      />,
    );

    const nextCaption = await screen.findByRole("textbox", { name: "Caption for beach.jpg" });
    await waitFor(() => expect(nextCaption).toHaveValue("A quiet shore"));

    // A reused editor carries the old item's selection into the new caption.
    expect(nextCaption).not.toBe(caption);
  });

  it("reports an autosave failure and resends the caption on retry", async () => {
    const user = userEvent.setup();
    const saveCaption = vi
      .spyOn(captionsApi, "saveCaption")
      .mockRejectedValueOnce(new Error("Disk is full"));

    renderWithProviders(
      <GalleryItemDialog
        items={[makeItem("sunset.png")]}
        index={0}
        onClose={vi.fn<() => void>()}
        onPrevious={vi.fn<() => void>()}
        onNext={vi.fn<() => void>()}
        onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
      />,
    );

    const dialog = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
    await user.click(within(dialog).getByRole("textbox", { name: "Caption for sunset.png" }));
    await user.keyboard(" at dusk");

    await waitFor(() =>
      expect(within(dialog).getByRole("status")).toHaveTextContent("Disk is full"),
    );

    saveCaption.mockResolvedValue({
      description: "Golden hour over the lake at dusk",
      has_description: true,
      has_caption_file: true,
      caption_status: "text",
      caption_file: `${HOME_PATH}\\sunset.txt`,
      issue_fixes: [],
      rule_findings: [],
      has_issue_file: false,
    });

    await user.click(within(dialog).getByRole("button", { name: "Retry" }));

    await waitFor(() => expect(within(dialog).getByRole("status")).toHaveTextContent("Saved"));
    expect(saveCaption).toHaveBeenCalledTimes(2);
  });

  it("offers no backup comparison when the folder has no caption backup", async () => {
    renderWithProviders(
      <GalleryItemDialog
        items={[makeItem("sunset.png")]}
        index={0}
        onClose={vi.fn<() => void>()}
        onPrevious={vi.fn<() => void>()}
        onNext={vi.fn<() => void>()}
        onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
      />,
    );

    const dialog = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
    expect(
      within(dialog).queryByRole("button", { name: /Compare the caption/ }),
    ).not.toBeInTheDocument();
  });

  it("shows a file's findings above its caption and marks them resolved with R", async () => {
    const user = userEvent.setup();
    const { fetchMock } = installMockBackend();
    const onCaptionSaved = vi.fn<(path: string, update: CaptionSaveResponse) => void>();
    renderWithProviders(
      <GalleryItemDialog
        items={[
          makeItem("sunset.png", {
            review: {
              has_issue_file: true,
              issue_fixes: ['Replace "lake" with "river".'],
              rule_findings: ["Caption is under 8 words."],
            },
          }),
        ]}
        index={0}
        onClose={vi.fn<() => void>()}
        onPrevious={vi.fn<() => void>()}
        onNext={vi.fn<() => void>()}
        onCaptionSaved={onCaptionSaved}
        onAutoCaptionItem={vi.fn<(item: GalleryItem) => void>()}
      />,
    );
    const dialog = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
    const findings = within(dialog).getByRole("region", {
      name: "Caption findings for sunset.png",
    });
    // Every finding renders directly on the card, so a review pass needs no extra click.
    expect(findings).toHaveTextContent('Replace "lake" with "river".');
    expect(findings).toHaveTextContent("Caption is under 8 words.");
    expect(findings.querySelector(".lucide-message-square-exclamation-point")).not.toBeNull();
    expect(findings.querySelector(".lucide-message-square-squiggle")).not.toBeNull();
    expect(
      within(dialog)
        .getByRole("button", { name: "Auto-caption sunset.png" })
        .querySelector(".lucide-message-square-sparkle"),
    ).not.toBeNull();

    (document.activeElement as HTMLElement | null)?.blur();
    await user.keyboard("r");

    await waitFor(() => expect(onCaptionSaved).toHaveBeenCalled());
    const resolve = fetchMock.mock.calls.find(
      ([input, init]) => String(input).startsWith("/api/caption?") && init?.method === "PUT",
    );
    expect(JSON.parse(String(resolve?.[1]?.body))).toMatchObject({ resolve_issue: true });
  });

  it("offers Reload and Overwrite when the caption changed elsewhere before Resolve", async () => {
    const user = userEvent.setup();
    installMockBackend();
    vi.spyOn(captionsApi, "saveCaption").mockRejectedValue(
      new ApiError(409, "The caption changed since it was loaded", "caption_conflict"),
    );
    renderWithProviders(
      <GalleryItemDialog
        items={[
          makeItem("sunset.png", { review: { has_issue_file: true, issue_fixes: ["Shorter."] } }),
        ]}
        index={0}
        onClose={vi.fn<() => void>()}
        onPrevious={vi.fn<() => void>()}
        onNext={vi.fn<() => void>()}
        onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
      />,
    );
    const dialog = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
    const findings = within(dialog).getByRole("region", {
      name: "Caption findings for sunset.png",
    });

    await user.click(within(findings).getByRole("button", { name: "Resolve" }));

    expect(await within(findings).findByRole("alert")).toHaveTextContent(
      "Reload or overwrite it, then resolve.",
    );
    expect(within(dialog).getByRole("button", { name: "Overwrite" })).toBeInTheDocument();
  });

  describe("quality card", () => {
    const noisy = () =>
      makeItem("sunset.png", {
        review: {
          quality_findings: [
            { check: "noise", severity: "warning", message: "Noisy." },
            { check: "dark", severity: "error", message: "Too dark to train." },
          ],
        },
      });

    it("shows the file's quality findings above the caption, with only a problem's symbol in red", async () => {
      renderWithProviders(
        <GalleryItemDialog
          items={[noisy()]}
          index={0}
          onClose={vi.fn<() => void>()}
          onPrevious={vi.fn<() => void>()}
          onNext={vi.fn<() => void>()}
          onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
        />,
      );

      const card = await screen.findByRole("region", { name: "Quality findings for sunset.png" });
      expect(
        within(card)
          .getByText(/Too dark to train\./)
          .closest("li"),
      ).toHaveClass("findings-card__entry--bad");
      expect(
        within(card)
          .getByText(/Noisy\./)
          .closest("li"),
      ).not.toHaveClass("findings-card__entry--bad");
    });

    it("keeps the file, clearing its findings, and opens the review from the card", async () => {
      const user = userEvent.setup();
      const { requestsTo } = installMockBackend();
      const onReviewQuality = vi.fn<(item: GalleryItem) => void>();
      const onCopied = vi.fn<() => void | Promise<void>>();
      renderWithProviders(
        <GalleryItemDialog
          items={[noisy()]}
          index={0}
          onClose={vi.fn<() => void>()}
          onPrevious={vi.fn<() => void>()}
          onNext={vi.fn<() => void>()}
          onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
          onReviewQuality={onReviewQuality}
          onCopied={onCopied}
        />,
      );
      const card = await screen.findByRole("region", { name: "Quality findings for sunset.png" });

      await user.click(within(card).getByRole("button", { name: "Review" }));
      await waitFor(() => expect(onReviewQuality).toHaveBeenCalled());

      await user.click(within(card).getByRole("button", { name: "Keep" }));

      await waitFor(() =>
        expect(
          screen.queryByRole("region", { name: "Quality findings for sunset.png" }),
        ).not.toBeInTheDocument(),
      );
      expect(requestsTo("/api/quality/dismiss", "POST")).toHaveLength(1);
      expect(onCopied).toHaveBeenCalled();
    });
  });

  it("keeps file actions in the header and only caption actions by the caption", async () => {
    installMockBackend({ captionBackups: { [`${HOME_PATH}\\sunset.png`]: "An older caption" } });
    renderWithProviders(
      <GalleryItemDialog
        items={[
          makeItem("sunset.png", {
            candidate: { has_candidate: true },
            review: {
              has_duplicate_file: true,
              has_issue_file: true,
              issue_fixes: ['The caption says "lake", but it is a river.'],
              quality_findings: [{ check: "noise", severity: "warning", message: "Noisy." }],
            },
          }),
        ]}
        index={0}
        hasCaptionBackup
        onClose={vi.fn<() => void>()}
        onPrevious={vi.fn<() => void>()}
        onNext={vi.fn<() => void>()}
        onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
        onResolveIssue={vi.fn<(item: GalleryItem) => void>()}
        onReviewCandidate={vi.fn<(item: GalleryItem) => void>()}
        onResolveDuplicate={vi.fn<(item: GalleryItem) => void>()}
        onReviewQuality={vi.fn<(item: GalleryItem) => void>()}
      />,
    );
    const dialog = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
    await within(dialog).findByRole("button", { name: /with its backup$/ });
    const actionRow = dialog.querySelector(".gallery-item-dialog__caption-actions") as HTMLElement;
    const ariaLabels = () =>
      [...actionRow.querySelectorAll("button")].map((button) => button.getAttribute("aria-label"));

    // Duplicate and candidate findings sit on tinted cards above the caption label.
    const label = within(dialog).getByText("Caption", { selector: "label" });
    for (const name of ["Review candidate for sunset.png", "Resolve duplicate for sunset.png"]) {
      const button = within(dialog).getByRole("button", { name });
      expect(button.closest(".findings-card")).not.toBeNull();
      expect(button.compareDocumentPosition(label) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(ariaLabels()).toEqual(["Compare the caption for sunset.png with its backup", "Copy"]);
    // The issue's own actions sit on its card, above the caption label.
    const card = within(dialog).getByRole("region", { name: "Caption findings for sunset.png" });
    expect(
      within(card).getByRole("button", { name: "Review caption issue for sunset.png" }),
    ).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Resolve" })).toBeInTheDocument();
    expect(card.compareDocumentPosition(label) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Toggling compare shows Restore inside the in-place diff overlay while keeping the toolbar.
    await userEvent
      .setup()
      .click(within(actionRow).getByRole("button", { name: /with its backup$/ }));
    expect(
      within(dialog).getByRole("button", { name: "Back to editing the caption for sunset.png" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      within(dialog).getByRole("button", { name: "Restore the backed up caption for sunset.png" }),
    ).toBeInTheDocument();
  });

  describe("caption backup", () => {
    const renderWithBackup = async (backup: string) => {
      installMockBackend({ captionBackups: { [`${HOME_PATH}\\sunset.png`]: backup } });
      const onClose = vi.fn<() => void>();
      renderWithProviders(
        <GalleryItemDialog
          items={[makeItem("sunset.png")]}
          index={0}
          hasCaptionBackup
          onClose={onClose}
          onPrevious={vi.fn<() => void>()}
          onNext={vi.fn<() => void>()}
          onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
        />,
      );
      const dialog = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
      const compare = await within(dialog).findByRole("button", {
        name: "Compare the caption for sunset.png with its backup",
      });
      return { dialog, compare, onClose };
    };

    it("shows word by word what restoring the backup would change", async () => {
      const user = userEvent.setup();
      const { dialog, compare } = await renderWithBackup("Golden hour over the calm lake");

      await user.click(compare);

      expect(compare).toHaveAccessibleName("Back to editing the caption for sunset.png");
      expect(compare).toHaveAttribute("aria-pressed", "true");
      const region = within(dialog).getByRole("region", {
        name: "Caption compared with its backup for sunset.png",
      });
      expect(region).toHaveTextContent("Golden hour over the calm lake");
      const text = region.querySelector("p.caption-diff");
      expect(text?.querySelector("ins")?.textContent?.trim()).toBe("calm");
      expect(text?.querySelector("del")).toBeNull();
      expect(region).toHaveTextContent("This captionBackup");
      expect(region.querySelector("p.caption-diff")).not.toHaveClass("caption-diff--json");
    });

    it("says when the caption already matches the backup", async () => {
      const user = userEvent.setup();
      const { dialog, compare } = await renderWithBackup("Golden hour over the lake");

      await user.click(compare);

      expect(
        within(dialog).getByRole("region", { name: /compared with its backup/ }),
      ).toHaveTextContent("Same as the backup");
      expect(
        within(dialog).getByRole("button", {
          name: "Restore the backed up caption for sunset.png",
        }),
      ).toBeDisabled();
    });

    it("restores the backup from the comparison and returns to the editor", async () => {
      const user = userEvent.setup();
      const saveCaption = vi.spyOn(captionsApi, "saveCaption");
      const { dialog, compare } = await renderWithBackup("The caption as it was backed up");

      await user.click(compare);
      await user.click(
        within(dialog).getByRole("button", {
          name: "Restore the backed up caption for sunset.png",
        }),
      );

      await waitFor(() =>
        expect(saveCaption).toHaveBeenLastCalledWith(
          `${HOME_PATH}\\sunset.png`,
          "The caption as it was backed up",
          { baseRevision: null },
        ),
      );
      expect(compare).toHaveAccessibleName("Compare the caption for sunset.png with its backup");
      expect(compare).toHaveAttribute("aria-pressed", "false");
      expect(within(dialog).queryByRole("region", { name: /compared with its backup/ })).toBeNull();
      expect(within(dialog).getByRole("textbox", { name: "Caption for sunset.png" })).toHaveValue(
        "The caption as it was backed up",
      );
    });

    it("steps out of the comparison on Escape before it closes the docked inspector", async () => {
      const user = userEvent.setup();
      installMockBackend({ captionBackups: { [`${HOME_PATH}\\sunset.png`]: "A different one" } });
      const onClose = vi.fn<() => void>();
      renderWithProviders(
        <GalleryItemDialog
          items={[makeItem("sunset.png")]}
          index={0}
          hasCaptionBackup
          onClose={onClose}
          onPrevious={vi.fn<() => void>()}
          onNext={vi.fn<() => void>()}
          onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
          focusView={false}
          onFocusViewChange={vi.fn<(focus: boolean) => void>()}
        />,
      );
      const inspector = await screen.findByRole("complementary", { name: "Viewing sunset.png" });

      await user.click(
        await within(inspector).findByRole("button", {
          name: "Compare the caption for sunset.png with its backup",
        }),
      );
      await user.keyboard("{Escape}");

      expect(
        within(inspector).queryByRole("region", { name: /compared with its backup/ }),
      ).toBeNull();
      expect(onClose).not.toHaveBeenCalled();

      await user.keyboard("{Escape}");
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("keeps comparing while paging, also while the next backup loads", async () => {
      const user = userEvent.setup();
      installMockBackend({
        captionBackups: {
          [`${HOME_PATH}\\sunset.png`]: "Golden hour over the calm lake",
          [`${HOME_PATH}\\beach.jpg`]: "A stormy shore at dusk",
        },
      });
      const items = [makeItem("sunset.png"), makeItem("beach.jpg")];
      const props = {
        items,
        hasCaptionBackup: true,
        onClose: vi.fn<() => void>(),
        onPrevious: vi.fn<() => void>(),
        onNext: vi.fn<() => void>(),
        onCaptionSaved: vi.fn<(path: string, update: CaptionSaveResponse) => void>(),
      };
      const { rerender } = renderWithProviders(<GalleryItemDialog {...props} index={0} />);
      const dialog = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
      await user.click(
        await within(dialog).findByRole("button", {
          name: "Compare the caption for sunset.png with its backup",
        }),
      );

      rerender(<GalleryItemDialog {...props} index={1} />);

      // Before the backup answers: still the comparison, never the editor in between.
      const region = screen.getByRole("region", {
        name: "Caption compared with its backup for beach.jpg",
      });
      expect(
        screen.getByRole("button", { name: "Back to editing the caption for beach.jpg" }),
      ).toBeInTheDocument();
      await waitFor(() => expect(region).toHaveTextContent("A stormy shore at dusk"));
    });

    it("steps out of the comparison on Escape before it closes the dialog", async () => {
      const user = userEvent.setup();
      const { dialog, compare, onClose } = await renderWithBackup("A different caption");

      await user.click(compare);
      await user.keyboard("{Escape}");

      expect(within(dialog).queryByRole("region", { name: /compared with its backup/ })).toBeNull();
      expect(onClose).not.toHaveBeenCalled();

      await user.keyboard("{Escape}");
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    });
  });
});

describe("GalleryItemDialog video editor action", () => {
  beforeEach(() => {
    installMockBackend();
  });

  function renderWithEditor(name: string, mediaType: "video" | "image") {
    const open = vi.fn<(videoPath: string) => void>();
    renderWithProviders(
      <VideoEditorContext
        value={{ open, openProject: vi.fn<(projectPath: string) => void>(), isOpen: false }}
      >
        <GalleryItemDialog
          items={[makeItem(name, { file: { media_type: mediaType } })]}
          index={0}
          onClose={vi.fn<() => void>()}
          onPrevious={vi.fn<() => void>()}
          onNext={vi.fn<() => void>()}
          onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
        />
      </VideoEditorContext>,
    );
    return open;
  }

  it("opens a supported video in the editor", async () => {
    const user = userEvent.setup();
    const open = renderWithEditor("clip.mov", "video");

    await user.click(
      await screen.findByRole("button", { name: "Open clip.mov in the video editor" }),
    );

    await waitFor(() => expect(open).toHaveBeenCalledWith(makeItem("clip.mov").file.path));
  });

  it("offers nothing for formats the editor cannot play or for stills", async () => {
    renderWithEditor("clip.mkv", "video");
    await screen.findByRole("dialog", { name: "Viewing clip.mkv" });

    expect(screen.queryByRole("button", { name: /in the video editor/ })).not.toBeInTheDocument();
  });
});

describe("GalleryItemDialog container focus rings", () => {
  beforeEach(() => {
    installMockBackend();
  });

  it("suppresses the focus ring on the docked inspector container while keeping button rings", async () => {
    renderWithProviders(
      <GalleryItemDialog
        items={[makeItem("sunset.png"), makeItem("beach.jpg")]}
        index={0}
        onClose={vi.fn<() => void>()}
        onPrevious={vi.fn<() => void>()}
        onNext={vi.fn<() => void>()}
        onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
        focusView={false}
        onFocusViewChange={vi.fn<(focus: boolean) => void>()}
      />,
    );

    const aside = await screen.findByRole("complementary", { name: "Viewing sunset.png" });
    const panel = aside.querySelector("[tabindex='-1']");
    expect(panel).not.toBeNull();
    expect(suppressesFocusRing(panel!, focusCss)).toBe(true);
    expect(
      suppressesFocusRing(within(aside).getByRole("button", { name: "Next item" }), focusCss),
    ).toBe(false);
  });

  it("suppresses the focus ring on the workspace Focus container while keeping button rings", async () => {
    renderWithProviders(
      <GalleryItemDialog
        items={[makeItem("sunset.png"), makeItem("beach.jpg")]}
        index={0}
        onClose={vi.fn<() => void>()}
        onPrevious={vi.fn<() => void>()}
        onNext={vi.fn<() => void>()}
        onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
        focusView
        onFocusViewChange={vi.fn<(focus: boolean) => void>()}
      />,
    );

    const focusView = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
    expect(focusView).toHaveAttribute("tabindex", "-1");
    expect(suppressesFocusRing(focusView, focusCss)).toBe(true);
    expect(
      suppressesFocusRing(within(focusView).getByRole("button", { name: "Next item" }), focusCss),
    ).toBe(false);
  });

  it("does not make the non-scrolling backup comparison container focusable", async () => {
    const user = userEvent.setup();
    installMockBackend({
      captionBackups: { [`${HOME_PATH}\\sunset.png`]: "An older caption" },
    });
    renderWithProviders(
      <GalleryItemDialog
        items={[makeItem("sunset.png"), makeItem("beach.jpg")]}
        index={0}
        hasCaptionBackup
        onClose={vi.fn<() => void>()}
        onPrevious={vi.fn<() => void>()}
        onNext={vi.fn<() => void>()}
        onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
        focusView={false}
        onFocusViewChange={vi.fn<(focus: boolean) => void>()}
      />,
    );

    const aside = await screen.findByRole("complementary", { name: "Viewing sunset.png" });
    await user.click(
      await within(aside).findByRole("button", {
        name: "Compare the caption for sunset.png with its backup",
      }),
    );

    const compare = within(aside).getByRole("region", {
      name: "Caption compared with its backup for sunset.png",
    });
    expect(compare).not.toHaveAttribute("tabindex");
  });
});

describe("GalleryItemDialog inspector disclosures", () => {
  beforeEach(() => {
    installMockBackend();
  });

  it("remembers collapsed and expanded disclosure sections across Focus view and remounts", async () => {
    const user = userEvent.setup();
    vi.spyOn(captionsApi, "fetchComfyWorkflow").mockResolvedValue({ has_workflow: true });
    vi.spyOn(captionsApi, "fetchComfyWorkflowPrompts").mockResolvedValue({
      has_workflow: true,
      matched_node_id: "7",
      orphan_prompts: [],
      has_editor_workflow: false,
      matched_by: [],
      branches: [
        {
          node_id: "7",
          class_type: "SaveImage",
          label: "Text to Image",
          filename_prefix: "sunset",
          is_preview: false,
          matches_filename: true,
          mismatches: [],
          prompts: [],
          parameters: [],
          loras: [],
          stages: [],
          shared: [],
          map: [],
        },
      ],
    });

    const item = makeItem("sunset.png", {
      caption: { has_caption_file: true, extension: ".txt" },
    });
    const baseProps = {
      items: [item],
      index: 0,
      onClose: vi.fn<() => void>(),
      onPrevious: vi.fn<() => void>(),
      onNext: vi.fn<() => void>(),
      onCaptionSaved: vi.fn<(path: string, update: CaptionSaveResponse) => void>(),
      onFocusViewChange: vi.fn<(focus: boolean) => void>(),
    };

    const view = renderWithProviders(<GalleryItemDialog {...baseProps} focusView={false} />);
    const aside = await screen.findByRole("complementary", { name: "Viewing sunset.png" });
    const detailsBtn = within(aside).getByRole("button", { name: "Details" });
    const workflowBtn = await within(aside).findByRole("button", { name: /ComfyUI workflow/ });
    const relatedBtn = within(aside).getByRole("button", { name: /Related files/ });

    expect(detailsBtn).toHaveAttribute("aria-expanded", "true");
    expect(workflowBtn).toHaveAttribute("aria-expanded", "true");
    expect(relatedBtn).toHaveAttribute("aria-expanded", "false");

    await user.click(detailsBtn);
    await user.click(workflowBtn);
    await user.click(relatedBtn);

    expect(detailsBtn).toHaveAttribute("aria-expanded", "false");
    expect(workflowBtn).toHaveAttribute("aria-expanded", "false");
    expect(relatedBtn).toHaveAttribute("aria-expanded", "true");

    // Switching to Focus view remounts the inspector body and keeps every disclosure's state.
    view.rerender(<GalleryItemDialog {...baseProps} focusView />);
    const focusDialog = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
    expect(within(focusDialog).getByRole("button", { name: "Details" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(
      await within(focusDialog).findByRole("button", { name: /ComfyUI workflow/ }),
    ).toHaveAttribute("aria-expanded", "false");
    expect(within(focusDialog).getByRole("button", { name: /Related files/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(within(focusDialog).getByText("sunset.txt")).toBeInTheDocument();

    // Closing and reopening the inspector also restores the remembered states.
    view.unmount();
    renderWithProviders(<GalleryItemDialog {...baseProps} focusView={false} />);
    const reopened = await screen.findByRole("complementary", { name: "Viewing sunset.png" });
    expect(within(reopened).getByRole("button", { name: "Details" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(
      await within(reopened).findByRole("button", { name: /ComfyUI workflow/ }),
    ).toHaveAttribute("aria-expanded", "false");
    expect(within(reopened).getByRole("button", { name: /Related files/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("shows the full filename in a tooltip when a related file name is truncated", async () => {
    const user = userEvent.setup();
    const longName =
      "very_long_dataset_filename_with_many_segments_for_truncation_tooltip_test_00001.png";
    const item = makeItem(longName, {
      caption: { has_caption_file: true, extension: ".txt" },
    });
    renderWithProviders(
      <GalleryItemDialog
        items={[item]}
        index={0}
        onClose={vi.fn<() => void>()}
        onPrevious={vi.fn<() => void>()}
        onNext={vi.fn<() => void>()}
        onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
        focusView={false}
        onFocusViewChange={vi.fn<(focus: boolean) => void>()}
      />,
    );

    const aside = await screen.findByRole("complementary", { name: `Viewing ${longName}` });
    await user.click(within(aside).getByRole("button", { name: /Related files/ }));

    const expectedCaptionName = longName.replace(/\.png$/, ".txt");
    const code = within(aside).getByText(expectedCaptionName);
    Object.defineProperty(code, "scrollWidth", { configurable: true, value: 480 });
    Object.defineProperty(code, "clientWidth", { configurable: true, value: 180 });

    await user.hover(code);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(expectedCaptionName);
  });
});
