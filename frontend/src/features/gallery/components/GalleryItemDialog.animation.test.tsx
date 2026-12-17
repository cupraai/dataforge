import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { HOME_PATH } from "@/test/fixtures";
import { makeItem } from "@/test/galleryItemDialog";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithProviders } from "@/test/renderWithProviders";
import * as mediaApi from "@/features/gallery/api/media";
import { importFiles } from "@/features/folder/api/files";
import { encodeVideoFrame, seekVideoTo } from "@/features/gallery/lib/videoFrameEncode";
import {
  convertAnimationToMp4,
  fetchAnimationToMp4State,
} from "@/features/gallery/api/animationToMp4";
import { GalleryItemDialog } from "./GalleryItemDialog";
import type {
  deleteMedia,
  previewMediaTransfer,
  transferSelectedMedia,
} from "@/features/gallery/api/media";
import type { previewFileImport } from "@/features/folder/api/files";
import type { CaptionSaveResponse } from "@/shared/types";

vi.mock("@/shared/lib/defer", () => ({
  deferNonCriticalWork: (callback: () => void) => {
    callback();
    return () => {};
  },
}));

vi.mock("@/features/gallery/api/media", async (importOriginal) => {
  const actual = await importOriginal<typeof mediaApi>();
  return {
    ...actual,
    deleteMedia: vi.fn<typeof deleteMedia>(actual.deleteMedia),
    previewMediaTransfer: vi.fn<typeof previewMediaTransfer>(),
    transferSelectedMedia: vi.fn<typeof transferSelectedMedia>(),
  };
});

// jsdom has no video decoder or 2D canvas, hence these mocked modules.
vi.mock("@/features/gallery/lib/videoFrameEncode", () => ({
  seekVideoTo: vi.fn<typeof seekVideoTo>(),
  encodeVideoFrame: vi.fn<typeof encodeVideoFrame>(),
}));

vi.mock("@/features/folder/api/files", () => ({
  importFiles: vi.fn<typeof importFiles>(),
  previewFileImport: vi.fn<typeof previewFileImport>(),
}));

vi.mock("@/features/gallery/api/animationToMp4", () => ({
  fetchAnimationToMp4State: vi.fn<typeof fetchAnimationToMp4State>(),
  convertAnimationToMp4: vi.fn<typeof convertAnimationToMp4>(),
}));

const seekVideoToMock = vi.mocked(seekVideoTo);
const encodeVideoFrameMock = vi.mocked(encodeVideoFrame);
const importFilesMock = vi.mocked(importFiles);

const fetchAnimationToMp4StateMock = vi.mocked(fetchAnimationToMp4State);
const convertAnimationToMp4Mock = vi.mocked(convertAnimationToMp4);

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

  describe("GIF viewing and frame capture", () => {
    // The mock backend answers /api/animation-info with 24 frames.
    const SAVED_GIF_FRAME_NAME = "loop_f0000.jpg";

    beforeEach(() => {
      importFilesMock
        .mockReset()
        .mockResolvedValue({ copied: [SAVED_GIF_FRAME_NAME], skipped: [], rejected: [] });
    });

    function renderGifDialog(overrides: Partial<Parameters<typeof GalleryItemDialog>[0]> = {}) {
      const props = {
        items: [makeItem("loop.gif", { media_type: "gif" as const })],
        index: 0,
        currentFolder: HOME_PATH,
        onClose: vi.fn<() => void>(),
        onPrevious: vi.fn<() => void>(),
        onNext: vi.fn<() => void>(),
        onCaptionSaved: vi.fn<(path: string, update: CaptionSaveResponse) => void>(),
        onCopied: vi.fn<() => void | Promise<void>>(),
        ...overrides,
      };

      renderWithProviders(<GalleryItemDialog {...props} />);
      return props;
    }

    it("renders through an img rather than a video element", async () => {
      renderGifDialog();

      const dialog = await screen.findByRole("dialog", { name: "Viewing loop.gif" });
      // A GIF handed to a <video> shows nothing, so gif is its own media type.
      expect(dialog.querySelector("video")).toBeNull();
      expect(within(dialog).getByRole("img", { name: "loop.gif" })).toBeInTheDocument();
    });

    it("hides the OS image preview the way a video does", async () => {
      renderGifDialog();

      const dialog = await screen.findByRole("dialog", { name: "Viewing loop.gif" });
      expect(
        within(dialog).queryByRole("button", { name: "Open in image preview" }),
      ).not.toBeInTheDocument();
    });

    it("keeps frame timing out of the meta strip", async () => {
      renderGifDialog();

      const dialog = await screen.findByRole("dialog", { name: "Viewing loop.gif" });
      // The frame count is fetched for the capture bar, and shown only there.
      expect(within(dialog).queryByText("fps")).not.toBeInTheDocument();
      expect(within(dialog).queryByText("Frames")).not.toBeInTheDocument();
    });

    it("scrubs by frame index and writes an indexed sibling JPG", async () => {
      const user = userEvent.setup();
      const { onCopied } = renderGifDialog();

      const dialog = await screen.findByRole("dialog", { name: "Viewing loop.gif" });
      await user.click(
        await within(dialog).findByRole("button", { name: "Save a frame from loop.gif" }),
      );

      const bar = within(dialog).getByRole("group", { name: "Frame capture" });
      const slider = within(bar).getByRole("slider", { name: "Frame position" });
      // 24 frames means indices 0..23, and whole-frame steps.
      expect(slider).toHaveAttribute("max", "23");
      expect(slider).toHaveAttribute("step", "1");

      await user.click(within(bar).getByRole("button", { name: "Save frame" }));

      await waitFor(() => expect(importFilesMock).toHaveBeenCalledTimes(1));
      const [destination, files, overwrite] = importFilesMock.mock.calls[0];
      expect(destination).toBe(HOME_PATH);
      expect(files[0].name).toBe(SAVED_GIF_FRAME_NAME);
      expect(overwrite).toBe(true);
      await waitFor(() => expect(onCopied).toHaveBeenCalledTimes(1));
    });

    it("never reaches for the video encoder", async () => {
      const user = userEvent.setup();
      renderGifDialog();

      const dialog = await screen.findByRole("dialog", { name: "Viewing loop.gif" });
      await user.click(
        await within(dialog).findByRole("button", { name: "Save a frame from loop.gif" }),
      );
      await user.click(within(dialog).getByRole("button", { name: "Save frame" }));

      await waitFor(() => expect(importFilesMock).toHaveBeenCalledTimes(1));
      // The GIF path fetches the decoded frame from the server; the canvas route
      // belongs to video alone.
      expect(seekVideoToMock).not.toHaveBeenCalled();
      expect(encodeVideoFrameMock).not.toHaveBeenCalled();
    });

    it("stays hidden without a destination folder", async () => {
      renderGifDialog({ currentFolder: undefined });

      const dialog = await screen.findByRole("dialog", { name: "Viewing loop.gif" });
      expect(
        within(dialog).queryByRole("button", { name: /save a frame/i }),
      ).not.toBeInTheDocument();
    });
  });
  describe("GIF to MP4 conversion", () => {
    const GIF_PATH = `${HOME_PATH}\\loop.gif`;
    const MP4_PATH = `${HOME_PATH}\\loop.mp4`;

    beforeEach(() => {
      fetchAnimationToMp4StateMock
        .mockReset()
        .mockResolvedValue({ path: GIF_PATH, target: MP4_PATH, target_exists: false });
      convertAnimationToMp4Mock.mockReset().mockResolvedValue({
        path: MP4_PATH,
        size: 4096,
        modified_at: "2026-03-15T15:00:00.000Z",
        frame_rate: 24,
      });
    });

    function renderDialog(overrides: Partial<Parameters<typeof GalleryItemDialog>[0]> = {}) {
      const props = {
        items: [makeItem("loop.gif", { media_type: "gif" as const })],
        index: 0,
        currentFolder: HOME_PATH,
        onClose: vi.fn<() => void>(),
        onPrevious: vi.fn<() => void>(),
        onNext: vi.fn<() => void>(),
        onCaptionSaved: vi.fn<(path: string, update: CaptionSaveResponse) => void>(),
        onCopied: vi.fn<() => void | Promise<void>>(),
        ...overrides,
      };

      renderWithProviders(<GalleryItemDialog {...props} />);
      return props;
    }

    it("writes the MP4 beside the GIF and reloads the folder", async () => {
      const user = userEvent.setup();
      const { onCopied } = renderDialog();

      const dialog = await screen.findByRole("dialog", { name: "Viewing loop.gif" });
      await user.click(within(dialog).getByRole("button", { name: "Convert loop.gif to MP4" }));

      await waitFor(() => expect(convertAnimationToMp4Mock).toHaveBeenCalledWith(GIF_PATH, false));
      const notifications = await screen.findByLabelText("Notifications");
      expect(within(notifications).getByRole("status")).toHaveTextContent(
        "Saved loop.mp4 at 24 fps.",
      );
      await waitFor(() => expect(onCopied).toHaveBeenCalledTimes(1));
    });

    it("prompts before replacing an MP4 already holding the name", async () => {
      const user = userEvent.setup();
      fetchAnimationToMp4StateMock.mockResolvedValue({
        path: GIF_PATH,
        target: MP4_PATH,
        target_exists: true,
      });
      renderDialog();

      const dialog = await screen.findByRole("dialog", { name: "Viewing loop.gif" });
      await user.click(within(dialog).getByRole("button", { name: "Convert loop.gif to MP4" }));

      const prompt = await screen.findByRole("alertdialog", { name: "Replace the existing MP4?" });
      expect(within(prompt).getByText("loop.mp4")).toBeInTheDocument();
      expect(convertAnimationToMp4Mock).not.toHaveBeenCalled();

      await user.click(within(prompt).getByRole("button", { name: "Replace" }));

      await waitFor(() => expect(convertAnimationToMp4Mock).toHaveBeenCalledWith(GIF_PATH, true));
    });

    it("offers nothing to convert on a still", async () => {
      renderDialog({ items: [makeItem("sunset.png")] });

      const dialog = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
      expect(within(dialog).queryByRole("button", { name: /convert/i })).not.toBeInTheDocument();
    });

    it("stays available without a destination folder, since it writes in place", async () => {
      renderDialog({ currentFolder: undefined });

      const dialog = await screen.findByRole("dialog", { name: "Viewing loop.gif" });
      expect(
        within(dialog).getByRole("button", { name: "Convert loop.gif to MP4" }),
      ).toBeInTheDocument();
    });
  });

  describe("animated WebP", () => {
    const WEBP_NAME = "loop.webp";
    const WEBP_PATH = `${HOME_PATH}\\${WEBP_NAME}`;
    const INFO_URL = `/api/animation-info?path=${encodeURIComponent(WEBP_PATH)}`;

    async function renderWebpDialog(frames: number) {
      const backend = installMockBackend({ animationFrames: { [WEBP_PATH]: frames } });
      renderWithProviders(
        <GalleryItemDialog
          items={[makeItem(WEBP_NAME)]}
          index={0}
          currentFolder={HOME_PATH}
          onClose={vi.fn<() => void>()}
          onPrevious={vi.fn<() => void>()}
          onNext={vi.fn<() => void>()}
          onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
          onCopied={vi.fn<() => void | Promise<void>>()}
        />,
      );
      const dialog = await screen.findByRole("dialog", { name: `Viewing ${WEBP_NAME}` });
      await waitFor(() => expect(backend.requestsTo(INFO_URL)).toHaveLength(1));
      return dialog;
    }

    it("steps and converts like a GIF once its frames are counted, and is not editable", async () => {
      const user = userEvent.setup();
      const dialog = await renderWebpDialog(4);

      await user.click(
        await within(dialog).findByRole("button", { name: "Save a frame from loop.webp" }),
      );

      const bar = within(dialog).getByRole("group", { name: "Frame capture" });
      expect(within(bar).getByRole("slider", { name: "Frame position" })).toHaveAttribute(
        "max",
        "3",
      );
      expect(
        within(dialog).getByRole("button", { name: "Convert loop.webp to MP4" }),
      ).toBeInTheDocument();
      expect(
        within(dialog).queryByRole("button", { name: "Edit loop.webp" }),
      ).not.toBeInTheDocument();
    });

    it("stays an editable still when it has one frame", async () => {
      const dialog = await renderWebpDialog(1);

      expect(within(dialog).getByRole("button", { name: "Edit loop.webp" })).toBeInTheDocument();
      expect(
        within(dialog).queryByRole("button", { name: /save a frame|convert/i }),
      ).not.toBeInTheDocument();
    });
  });
});
