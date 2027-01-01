import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { HOME_PATH, homeFolder, type MediaItemOverrides } from "@/test/fixtures";
import { makeItem } from "@/test/galleryItemDialog";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithProviders } from "@/test/renderWithProviders";
import { stubVideoElement } from "@/test/videoElement";
import type { CaptionSaveResponse, GalleryItem } from "@/shared/types";
import type * as videoEditApi from "@/features/editing/video/api/videoEdit";
import {
  applyVideoEdit,
  fetchVideoEditState,
  revertVideoEdit,
  transcodeVideo,
} from "@/features/editing/video/api/videoEdit";
import { GalleryItemDialog } from "./GalleryItemDialog";
import { RESTING_EFFECTS } from "@/entities/edit/audioEffects";
import { RESTING_ADJUST } from "@/entities/edit/colorAdjust";
import { previewMuted, previewVolume } from "@/features/editing/video/videoSound";
import type { cancelVideoEdit } from "@/features/editing/video/api/videoEdit";

vi.mock("@/shared/lib/defer", () => ({
  deferNonCriticalWork: (callback: () => void) => {
    callback();
    return () => {};
  },
}));

vi.mock("@/features/editing/video/api/videoEdit", async (importOriginal) => {
  const actual = await importOriginal<typeof videoEditApi>();
  return {
    ...actual,
    fetchVideoEditState: vi.fn<typeof fetchVideoEditState>(),
    applyVideoEdit: vi.fn<typeof applyVideoEdit>(),
    cancelVideoEdit: vi.fn<typeof cancelVideoEdit>(),
    revertVideoEdit: vi.fn<typeof revertVideoEdit>(),
    transcodeVideo: vi.fn<typeof transcodeVideo>(),
  };
});

const fetchStateMock = vi.mocked(fetchVideoEditState);
const applyMock = vi.mocked(applyVideoEdit);
const revertMock = vi.mocked(revertVideoEdit);
const transcodeMock = vi.mocked(transcodeVideo);

const RESTING_AUDIO_SPEC = {
  fade_in: 0,
  fade_out: 0,
  fade_curve: "equal_power" as const,
  level: "unchanged" as const,
  pitch: 0,
  audio_effects: { ...RESTING_EFFECTS },
};

const EDITED = {
  path: `${HOME_PATH}\\clip.mp4`,
  size: 1024,
  modified_at: "2026-03-15T15:00:00.000Z",
  width: 960,
  height: 540,
  has_backup: true,
  replaced_externally: false,
};

describe("GalleryItemDialog", () => {
  describe("video editing", () => {
    let restoreVideo: (() => void) | undefined;

    beforeEach(() => {
      installMockBackend();
      restoreVideo = stubVideoElement({ duration: 12, width: 1920, height: 1080 });
      fetchStateMock
        .mockReset()
        .mockResolvedValue({ path: `${HOME_PATH}\\clip.mp4`, has_backup: false, spec: null });
      applyMock.mockReset().mockResolvedValue(EDITED);
      revertMock.mockReset().mockResolvedValue({ ...EDITED, has_backup: false });
    });

    afterEach(() => {
      // `vi.restoreAllMocks()` does not undo `defineProperty`.
      restoreVideo?.();
      restoreVideo = undefined;
    });

    function dialogProps(item: GalleryItem, overrides: Record<string, unknown> = {}) {
      return {
        items: [item],
        index: 0,
        currentFolder: HOME_PATH,
        onClose: vi.fn<() => void>(),
        onPrevious: vi.fn<() => void>(),
        onNext: vi.fn<() => void>(),
        onCaptionSaved: vi.fn<(path: string, update: CaptionSaveResponse) => void>(),
        onCopied: vi.fn<() => void | Promise<void>>(),
        ...overrides,
      };
    }

    function renderDialog(item: GalleryItem, overrides: Record<string, unknown> = {}) {
      const props = dialogProps(item, overrides);
      renderWithProviders(<GalleryItemDialog {...props} />);
      return props;
    }

    function videoItem(overrides: MediaItemOverrides = {}): GalleryItem {
      return makeItem("clip.mp4", {
        ...overrides,
        file: { media_type: "video", ...overrides.file },
      });
    }

    it("names a video the browser cannot play, and converts it in place", async () => {
      // An unsupported codec must not look like a video still loading.
      const user = userEvent.setup();
      const props = renderDialog(videoItem());
      const dialog = await screen.findByRole("dialog", { name: "Viewing clip.mp4" });

      fireEvent.error(dialog.querySelector("video")!);

      const notice = await within(dialog).findByRole("alert");
      expect(notice).toHaveTextContent("Format not supported");
      expect(within(dialog).getByRole("button", { name: "Edit clip.mp4" })).toBeDisabled();

      transcodeMock.mockResolvedValue(EDITED);
      await user.click(within(notice).getByRole("button", { name: "Convert to H.264" }));

      await waitFor(() => expect(transcodeMock).toHaveBeenCalledWith(EDITED.path));
      expect(await screen.findByText(/Converted clip\.mp4 to H\.264/)).toBeInTheDocument();
      expect(props.onCopied).toHaveBeenCalled();
    });

    async function openEditMode(user: ReturnType<typeof userEvent.setup>) {
      const dialog = await screen.findByRole("dialog", { name: "Viewing clip.mp4" });
      // Metadata never lands on its own in jsdom, so the timeline stays disabled without it.
      fireEvent.loadedMetadata(dialog.querySelector("video")!);
      await user.click(within(dialog).getByRole("button", { name: "Edit clip.mp4" }));
      // Editing swaps in the original, so the browser mounts a fresh element and reports again.
      fireEvent.loadedMetadata(dialog.querySelector("video")!);
      return dialog;
    }

    /** The Speed tool's exact rate field applies a typed rate on Enter. */
    async function typeSpeed(
      user: ReturnType<typeof userEvent.setup>,
      dialog: HTMLElement,
      speed: string,
    ) {
      const field = within(dialog).getByRole("textbox", { name: "Speed value" });
      await user.clear(field);
      await user.type(field, `${speed}{Enter}`);
    }

    describe("opened by a card in a mode", () => {
      it("starts editing", async () => {
        renderDialog(videoItem(), { openIntent: { mode: "edit" } });

        const dialog = await screen.findByRole("dialog", { name: "Viewing clip.mp4" });
        expect(within(dialog).getByRole("group", { name: "Video editing" })).toBeInTheDocument();
      });

      it("starts capturing a frame", async () => {
        renderDialog(videoItem(), { openIntent: { mode: "frame" } });

        const dialog = await screen.findByRole("dialog", { name: "Viewing clip.mp4" });
        expect(
          within(dialog).getByRole("button", { name: /^Exit frame capture/ }),
        ).toBeInTheDocument();
      });

      it("drops a mode the file cannot take", async () => {
        const item = makeItem("photo.png", { file: { media_type: "image" } });
        renderDialog(item, { openIntent: { mode: "frame" } });

        const dialog = await screen.findByRole("dialog", { name: "Viewing photo.png" });
        expect(within(dialog).queryByRole("button", { name: /^Exit frame capture/ })).toBeNull();
      });

      it("takes a new request on an open dialog, and the same one after leaving it", async () => {
        const user = userEvent.setup();
        const props = dialogProps(videoItem());
        const { rerender } = renderWithProviders(<GalleryItemDialog {...props} />);
        const dialog = await screen.findByRole("dialog", { name: "Viewing clip.mp4" });

        rerender(<GalleryItemDialog {...props} openIntent={{ mode: "edit" }} />);
        await within(dialog).findByRole("group", { name: "Video editing" });
        await user.click(within(dialog).getByRole("button", { name: "Close" }));
        expect(within(dialog).queryByRole("group", { name: "Video editing" })).toBeNull();

        rerender(<GalleryItemDialog {...props} openIntent={{ mode: "edit" }} />);

        expect(
          await within(dialog).findByRole("group", { name: "Video editing" }),
        ).toBeInTheDocument();
      });

      it("stays out of the mode once left, whatever else re-renders", async () => {
        const user = userEvent.setup();
        const openIntent = { mode: "edit" };
        const props = dialogProps(videoItem(), { openIntent });
        const { rerender } = renderWithProviders(<GalleryItemDialog {...props} />);
        const dialog = await screen.findByRole("dialog", { name: "Viewing clip.mp4" });

        await user.click(within(dialog).getByRole("button", { name: "Close" }));
        rerender(<GalleryItemDialog {...props} searchQuery="lake" />);

        expect(within(dialog).queryByRole("group", { name: "Video editing" })).toBeNull();
      });
    });

    it("hands a still image to the image editor rather than this one", async () => {
      // One toggle/mode flag: a still reaching the video panel would be a silent mix-up.
      const user = userEvent.setup();
      renderDialog(makeItem("sunset.png"));

      const dialog = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
      await user.click(within(dialog).getByRole("button", { name: "Edit sunset.png" }));

      expect(
        within(dialog).queryByRole("group", { name: "Video editing" }),
      ).not.toBeInTheDocument();
      expect(within(dialog).getByRole("group", { name: "Image editing" })).toBeInTheDocument();
    });

    it("opens the panel and surrenders the native controls", async () => {
      const user = userEvent.setup();
      renderDialog(videoItem());

      const dialog = await openEditMode(user);

      expect(within(dialog).getByRole("group", { name: "Video editing" })).toBeInTheDocument();
      expect(dialog.querySelector("video")).not.toHaveAttribute("controls");
    });

    it("autoplays the preview muted, looping the trim band rather than the file", async () => {
      const user = userEvent.setup();
      renderDialog(videoItem());
      const dialog = await screen.findByRole("dialog", { name: "Viewing clip.mp4" });
      expect(dialog.querySelector("video")).toHaveAttribute("loop");
      fireEvent.loadedMetadata(dialog.querySelector("video")!);

      await user.click(within(dialog).getByRole("button", { name: "Edit clip.mp4" }));
      const video = dialog.querySelector("video")!;
      const pause = vi.spyOn(video, "pause");
      fireEvent.loadedMetadata(video);

      expect(video).toHaveAttribute("autoplay");
      expect(video).not.toHaveAttribute("loop");
      // React never reflects muted to an attribute.
      expect(video.muted).toBe(true);
      expect(pause).not.toHaveBeenCalled();
    });

    it("puts the caption and metadata away, and brings them back on exit", async () => {
      const user = userEvent.setup();
      renderDialog(videoItem());
      const dialog = await openEditMode(user);

      expect(within(dialog).queryByLabelText(/^Caption for/)).not.toBeInTheDocument();

      await user.click(within(dialog).getByRole("button", { name: "Close" }));

      expect(within(dialog).getByLabelText(/^Caption for/)).toBeInTheDocument();
    });

    it("plays the stored original rather than the current render", async () => {
      const user = userEvent.setup();
      renderDialog(videoItem());

      const dialog = await openEditMode(user);

      expect(dialog.querySelector("video")?.getAttribute("src")).toContain("original=1");
    });

    it("keeps the transport working after navigating with the mode sticky", async () => {
      // Video remounts on item and mode; listeners bound only to mode were left on a discarded element.
      const user = userEvent.setup();
      const items = [videoItem(), makeItem("second.mp4", { file: { media_type: "video" } })];
      const props = {
        items,
        index: 0,
        currentFolder: HOME_PATH,
        onClose: vi.fn<() => void>(),
        onPrevious: vi.fn<() => void>(),
        onNext: vi.fn<() => void>(),
        onCaptionSaved: vi.fn<(path: string, update: CaptionSaveResponse) => void>(),
        onCopied: vi.fn<() => void | Promise<void>>(),
      };
      const { rerender } = renderWithProviders(<GalleryItemDialog {...props} />);
      const dialog = await openEditMode(user);
      const transport = () => within(dialog).getByRole("button", { name: /(Play|Pause) preview/ });

      fireEvent.play(dialog.querySelector("video")!);
      expect(transport()).toHaveAccessibleName("Pause preview");

      rerender(<GalleryItemDialog {...props} index={1} />);
      const swapped = dialog.querySelector("video")!;
      fireEvent.loadedMetadata(swapped);

      fireEvent.play(swapped);
      expect(transport()).toHaveAccessibleName("Pause preview");

      fireEvent.pause(swapped);
      expect(transport()).toHaveAccessibleName("Play preview");
    });

    it("re-seeds from the item it navigated to, not the one it left", async () => {
      // Fetch must wait for duration: seeding against NaN collapsed the timeline to 0:00-0:00.
      const user = userEvent.setup();
      const items = [videoItem(), makeItem("second.mp4", { file: { media_type: "video" } })];
      const props = {
        items,
        index: 0,
        currentFolder: HOME_PATH,
        onClose: vi.fn<() => void>(),
        onPrevious: vi.fn<() => void>(),
        onNext: vi.fn<() => void>(),
        onCaptionSaved: vi.fn<(path: string, update: CaptionSaveResponse) => void>(),
        onCopied: vi.fn<() => void | Promise<void>>(),
      };
      fetchStateMock.mockImplementation(async (mediaPath: string) => ({
        path: mediaPath,
        has_backup: mediaPath.endsWith("second.mp4"),
        spec: mediaPath.endsWith("second.mp4")
          ? {
              masks: [],
              trim_start: 3,
              trim_end: 9,
              crop: null,
              speed: 2,
              scale: 1,
              volume: 1,
              ...RESTING_AUDIO_SPEC,
              transcode: false,
              adjust: { ...RESTING_ADJUST },
            }
          : null,
      }));

      const { rerender } = renderWithProviders(<GalleryItemDialog {...props} />);
      const dialog = await openEditMode(user);
      const trimStart = () => within(dialog).getByRole("slider", { name: "Trim start" });
      const trimEnd = () => within(dialog).getByRole("slider", { name: "Trim end" });

      await waitFor(() => expect(trimStart()).toHaveAttribute("aria-valuenow", "0"));

      rerender(<GalleryItemDialog {...props} index={1} />);
      fireEvent.loadedMetadata(dialog.querySelector("video")!);

      // 3 and 9 of source, halved: this clip's stored spec doubles the speed.
      await waitFor(() => expect(trimStart()).toHaveAttribute("aria-valuenow", "1.5"));
      expect(trimEnd()).toHaveAttribute("aria-valuenow", "4.5");
      expect(within(dialog).getByRole("tab", { name: "Speed, changed" })).toBeInTheDocument();

      // ...and back the other way: the second clip's values must not follow the first.
      rerender(<GalleryItemDialog {...props} index={0} />);
      fireEvent.loadedMetadata(dialog.querySelector("video")!);

      await waitFor(() => expect(trimEnd()).toHaveAttribute("aria-valuenow", "12"));
      expect(trimStart()).toHaveAttribute("aria-valuenow", "0");
      expect(within(dialog).getByRole("tab", { name: "Speed" })).toBeInTheDocument();
    });

    it("restores the shape a stored crop was framed with", async () => {
      const user = userEvent.setup();
      fetchStateMock.mockResolvedValue({
        path: `${HOME_PATH}\\clip.mp4`,
        has_backup: true,
        spec: {
          masks: [],
          trim_start: 0,
          trim_end: null,
          // 1080 wide of a 1920x1080 frame: square.
          crop: { x: 0.21875, y: 0, width: 0.5625, height: 1 },
          speed: 1,
          scale: 1,
          volume: 1,
          ...RESTING_AUDIO_SPEC,
          transcode: false,
          adjust: { ...RESTING_ADJUST },
        },
      });
      renderDialog(videoItem({ edit: { has_backup: true } }));
      const dialog = await openEditMode(user);

      await user.click(within(dialog).getByRole("tab", { name: /^Crop/ }));

      await waitFor(() => {
        expect(
          within(within(dialog).getByRole("group", { name: "Aspect" })).getByRole("button", {
            name: "1:1",
          }),
        ).toHaveAttribute("aria-pressed", "true");
      });
    });

    it("forgets the shape when navigation lands on another video", async () => {
      const user = userEvent.setup();
      const items = [videoItem(), makeItem("second.mp4", { file: { media_type: "video" } })];
      const props = {
        items,
        index: 0,
        currentFolder: HOME_PATH,
        onClose: vi.fn<() => void>(),
        onPrevious: vi.fn<() => void>(),
        onNext: vi.fn<() => void>(),
        onCaptionSaved: vi.fn<(path: string, update: CaptionSaveResponse) => void>(),
        onCopied: vi.fn<() => void | Promise<void>>(),
      };
      const { rerender } = renderWithProviders(<GalleryItemDialog {...props} />);
      const dialog = await openEditMode(user);

      await user.click(within(dialog).getByRole("tab", { name: /^Crop/ }));
      await user.click(
        within(within(dialog).getByRole("group", { name: "Aspect" })).getByRole("button", {
          name: "1:1",
        }),
      );
      expect(
        within(within(dialog).getByRole("group", { name: "Aspect" })).getByRole("button", {
          name: "1:1",
        }),
      ).toHaveAttribute("aria-pressed", "true");

      rerender(<GalleryItemDialog {...props} index={1} />);
      fireEvent.loadedMetadata(dialog.querySelector("video")!);

      // Crop tool still selected: an uncropped frame must not read "1:1".
      await waitFor(() => {
        expect(
          within(within(dialog).getByRole("group", { name: "Aspect" })).getByRole("button", {
            name: "Original",
          }),
        ).toHaveAttribute("aria-pressed", "true");
      });
      expect(within(dialog).getByRole("tab", { name: /^Crop/ })).toHaveAccessibleName("Crop");
    });

    it("puts the original back when every value is dialled to where it started", async () => {
      // Identity vs on-disk spec: an untouched source left Apply disabled on a return to 1x.
      const user = userEvent.setup();
      fetchStateMock.mockResolvedValue({
        path: `${HOME_PATH}\\clip.mp4`,
        has_backup: true,
        spec: {
          masks: [],
          trim_start: 0,
          trim_end: null,
          crop: null,
          speed: 2,
          scale: 1,
          volume: 1,
          ...RESTING_AUDIO_SPEC,
          transcode: false,
          adjust: { ...RESTING_ADJUST },
        },
      });
      renderDialog(videoItem({ edit: { has_backup: true } }));
      const dialog = await openEditMode(user);

      await user.click(within(dialog).getByRole("tab", { name: /^Speed/ }));
      await waitFor(() => {
        expect(within(dialog).getByRole("textbox", { name: "Speed value" })).toHaveValue("2.00×");
      });
      expect(within(dialog).getByRole("button", { name: "Apply" })).toBeDisabled();

      await typeSpeed(user, dialog, "1");

      expect(within(dialog).getByRole("button", { name: "Apply" })).toBeEnabled();
      await user.click(within(dialog).getByRole("button", { name: "Apply" }));

      // Restored rather than re-encoded: the backup already holds exactly this file.
      await waitFor(() => expect(revertMock).toHaveBeenCalledWith(`${HOME_PATH}\\clip.mp4`));
      expect(applyMock).not.toHaveBeenCalled();
    });

    it("can unmute the preview, which edit mode otherwise leaves no way to hear", async () => {
      const user = userEvent.setup();
      renderDialog(videoItem());
      const dialog = await openEditMode(user);
      const video = dialog.querySelector("video")!;

      expect(video.muted).toBe(true);

      await user.click(within(dialog).getByRole("button", { name: "Unmute preview" }));

      expect(video.muted).toBe(false);

      await user.click(within(dialog).getByRole("button", { name: "Mute preview" }));

      expect(video.muted).toBe(true);
    });

    describe("remembered sound", () => {
      afterEach(() => {
        previewMuted.set(true);
        previewVolume.set(1);
      });

      it("starts the next video as loud as the native controls left the last", async () => {
        const items = [videoItem(), makeItem("other.mp4", { file: { media_type: "video" } })];
        const props = dialogProps(items[0], { items });
        const { rerender } = renderWithProviders(<GalleryItemDialog {...props} />);
        const dialog = await screen.findByRole("dialog", { name: "Viewing clip.mp4" });
        const first = dialog.querySelector("video")!;
        fireEvent.loadedMetadata(first);
        expect(first.muted).toBe(true);

        // jsdom queues volumechange asynchronously, matching the HTML spec.
        first.muted = false;
        first.volume = 0.4;
        await waitFor(() => {
          expect(window.localStorage.getItem("video-preview-muted")).toBe("false");
          expect(window.localStorage.getItem("video-preview-volume")).toBe("0.4");
        });
        rerender(<GalleryItemDialog {...props} index={1} />);
        await screen.findByRole("dialog", { name: "Viewing other.mp4" });
        const second = dialog.querySelector("video")!;
        expect(second).not.toBe(first);
        fireEvent.loadedMetadata(second);

        expect(second.muted).toBe(false);
        expect(second.volume).toBe(0.4);
        expect(window.localStorage.getItem("video-preview-muted")).toBe("false");
        expect(window.localStorage.getItem("video-preview-volume")).toBe("0.4");
      });

      it("carries the viewer's setting into edit mode and back out", async () => {
        const user = userEvent.setup();
        previewMuted.set(false);
        renderDialog(videoItem());
        const dialog = await openEditMode(user);

        expect(dialog.querySelector("video")!.muted).toBe(false);
        await user.click(within(dialog).getByRole("button", { name: "Mute preview" }));
        fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() =>
          expect(within(dialog).queryByRole("group", { name: "Video editing" })).toBeNull(),
        );

        const video = dialog.querySelector("video")!;
        fireEvent.loadedMetadata(video);
        expect(video.muted).toBe(true);
      });
    });

    it("turns frame capture off when editing starts", async () => {
      const user = userEvent.setup();
      renderDialog(videoItem());
      const dialog = await screen.findByRole("dialog", { name: "Viewing clip.mp4" });
      fireEvent.loadedMetadata(dialog.querySelector("video")!);

      await user.click(within(dialog).getByRole("button", { name: "Save a frame from clip.mp4" }));
      await user.click(within(dialog).getByRole("button", { name: "Edit clip.mp4" }));

      expect(
        within(dialog).queryByRole("group", { name: "Frame capture" }),
      ).not.toBeInTheDocument();
      expect(within(dialog).getByRole("group", { name: "Video editing" })).toBeInTheDocument();
    });

    it("steps out of the mode on Escape before it closes the dialog", async () => {
      const user = userEvent.setup();
      const props = renderDialog(videoItem());
      const dialog = await openEditMode(user);

      fireEvent.keyDown(window, { key: "Escape" });

      await waitFor(() => {
        expect(
          within(dialog).queryByRole("group", { name: "Video editing" }),
        ).not.toBeInTheDocument();
      });
      expect(props.onClose).not.toHaveBeenCalled();

      fireEvent.keyDown(window, { key: "Escape" });
      await waitFor(() => expect(props.onClose).toHaveBeenCalled());
    });

    it("posts the drafted spec and leaves the mode so the result is visible", async () => {
      const user = userEvent.setup();
      const props = renderDialog(videoItem());
      const dialog = await openEditMode(user);

      await user.click(within(dialog).getByRole("tab", { name: /^Speed/ }));
      await typeSpeed(user, dialog, "0.5");
      await user.click(within(dialog).getByRole("button", { name: "Apply" }));

      await waitFor(() => expect(applyMock).toHaveBeenCalled());
      expect(applyMock.mock.calls[0][0]).toBe(`${HOME_PATH}\\clip.mp4`);
      expect(applyMock.mock.calls[0][1]).toEqual({
        masks: [],
        trim_start: 0,
        trim_end: null,
        crop: null,
        speed: 0.5,
        scale: 1,
        fit: null,
        frame_rate: null,
        volume: 1,
        transcode: false,
        adjust: { ...RESTING_ADJUST },
        auto_adjust: null,
        effect: null,
        ...RESTING_AUDIO_SPEC,
      });
      await waitFor(() => expect(props.onCopied).toHaveBeenCalled());
      // The editor already plays the original, so nothing swaps back.
      expect(within(dialog).getByRole("group", { name: "Video editing" })).toBeInTheDocument();
      expect(dialog.querySelector("video")?.getAttribute("src")).toContain("original=1");
    });

    it("goes quiet once the draft matches what it just wrote", async () => {
      const user = userEvent.setup();
      renderDialog(videoItem());
      const dialog = await openEditMode(user);

      await user.click(within(dialog).getByRole("tab", { name: /^Speed/ }));
      await typeSpeed(user, dialog, "0.5");
      expect(within(dialog).getByRole("button", { name: "Apply" })).toBeEnabled();

      await user.click(within(dialog).getByRole("button", { name: "Apply" }));

      await waitFor(() => {
        expect(within(dialog).getByRole("button", { name: "Apply" })).toBeDisabled();
      });
      // ...and wakes up again for a different edit.
      await typeSpeed(user, dialog, "2");
      expect(within(dialog).getByRole("button", { name: "Apply" })).toBeEnabled();
    });

    it("survives the listing learning about the backup it just made", async () => {
      // Apply flips has_backup; resetting on it clears duration with nothing to fire loadedmetadata.
      const user = userEvent.setup();
      const item = videoItem();
      const props = {
        items: [item],
        index: 0,
        currentFolder: HOME_PATH,
        onClose: vi.fn<() => void>(),
        onPrevious: vi.fn<() => void>(),
        onNext: vi.fn<() => void>(),
        onCaptionSaved: vi.fn<(path: string, update: CaptionSaveResponse) => void>(),
        onCopied: vi.fn<() => void | Promise<void>>(),
      };
      const { rerender } = renderWithProviders(<GalleryItemDialog {...props} />);
      const dialog = await openEditMode(user);

      rerender(
        <GalleryItemDialog
          {...props}
          items={[{ ...item, edit: { ...item.edit, has_backup: true } }]}
        />,
      );

      expect(
        within(dialog).queryByText("The timeline loads with the video."),
      ).not.toBeInTheDocument();
      expect(within(dialog).getByRole("slider", { name: "Trim start" })).toBeEnabled();
    });

    it("locks exit while a render is in flight", async () => {
      const user = userEvent.setup();
      let release: (value: typeof EDITED) => void = () => {};
      applyMock.mockReturnValue(
        new Promise((resolve) => {
          release = resolve;
        }),
      );
      renderDialog(videoItem());
      const dialog = await openEditMode(user);

      await user.click(within(dialog).getByRole("tab", { name: /^Speed/ }));
      await typeSpeed(user, dialog, "2");
      await user.click(within(dialog).getByRole("button", { name: "Apply" }));

      await waitFor(() => {
        expect(within(dialog).getByRole("button", { name: "Close editor" })).toBeDisabled();
      });

      release(EDITED);
      await waitFor(() => expect(applyMock).toHaveBeenCalled());
    });

    it("reports a failed render and stays in the mode", async () => {
      const user = userEvent.setup();
      applyMock.mockRejectedValue(new Error("Invalid filter"));
      renderDialog(videoItem());
      const dialog = await openEditMode(user);

      await user.click(within(dialog).getByRole("tab", { name: /^Speed/ }));
      await typeSpeed(user, dialog, "2");
      await user.click(within(dialog).getByRole("button", { name: "Apply" }));

      expect(await screen.findByText(/Could not edit clip.mp4/)).toBeInTheDocument();
      expect(within(dialog).getByRole("group", { name: "Video editing" })).toBeInTheDocument();
    });

    it("confirms before restoring the original", async () => {
      const user = userEvent.setup();
      fetchStateMock.mockResolvedValue({
        path: `${HOME_PATH}\\clip.mp4`,
        has_backup: true,
        spec: null,
      });
      renderDialog(videoItem({ edit: { has_backup: true } }));
      const dialog = await openEditMode(user);

      await user.click(await within(dialog).findByRole("button", { name: "Revert" }));

      expect(revertMock).not.toHaveBeenCalled();
      await user.click(screen.getByRole("button", { name: "Restore" }));
      await waitFor(() => expect(revertMock).toHaveBeenCalledWith(`${HOME_PATH}\\clip.mp4`));
    });

    it("shows the video audio waveform strip, Frame rate, and Audio details in Focus view and Inspector, and hides the strip for silent videos", async () => {
      const sounding = videoItem({ file: { duration: 12, frame_rate: 29.97, has_audio: true } });
      installMockBackend({
        folderByPath: {
          [HOME_PATH]: {
            ...homeFolder,
            items: [sounding],
            item_count: 1,
          },
        },
      });

      const view = renderWithProviders(
        <GalleryItemDialog
          items={[sounding]}
          index={0}
          currentFolder={HOME_PATH}
          focusView
          onFocusViewChange={vi.fn<(focus: boolean) => void>()}
          onClose={vi.fn<() => void>()}
          onPrevious={vi.fn<() => void>()}
          onNext={vi.fn<() => void>()}
          onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
        />,
      );

      expect(
        await screen.findByRole("slider", { name: "Audio track position" }),
      ).toBeInTheDocument();
      expect(screen.getByText("29.97 fps")).toBeInTheDocument();
      expect(await screen.findByText("AAC · Stereo · 48 kHz · 192 kb/s")).toBeInTheDocument();

      const silent = videoItem({
        file: { name: "silent.mp4", duration: 12, frame_rate: 24, has_audio: false },
      });
      view.rerender(
        <GalleryItemDialog
          items={[silent]}
          index={0}
          currentFolder={HOME_PATH}
          focusView={false}
          onFocusViewChange={vi.fn<(focus: boolean) => void>()}
          onClose={vi.fn<() => void>()}
          onPrevious={vi.fn<() => void>()}
          onNext={vi.fn<() => void>()}
          onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
        />,
      );

      expect(
        screen.queryByRole("slider", { name: "Audio track position" }),
      ).not.toBeInTheDocument();
      expect(screen.getByText("24 fps")).toBeInTheDocument();
      expect(await screen.findByText("None")).toBeInTheDocument();
    });

    it("drops the mode when navigation lands on something it cannot edit", async () => {
      const user = userEvent.setup();
      const items = [videoItem(), makeItem("sunset.png")];
      const { rerender } = renderWithProviders(
        <GalleryItemDialog
          items={items}
          index={0}
          currentFolder={HOME_PATH}
          onClose={vi.fn<() => void>()}
          onPrevious={vi.fn<() => void>()}
          onNext={vi.fn<() => void>()}
          onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
        />,
      );

      await openEditMode(user);

      rerender(
        <GalleryItemDialog
          items={items}
          index={1}
          currentFolder={HOME_PATH}
          onClose={vi.fn<() => void>()}
          onPrevious={vi.fn<() => void>()}
          onNext={vi.fn<() => void>()}
          onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
        />,
      );

      const dialog = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
      expect(
        within(dialog).queryByRole("group", { name: "Video editing" }),
      ).not.toBeInTheDocument();
    });
  });
});
