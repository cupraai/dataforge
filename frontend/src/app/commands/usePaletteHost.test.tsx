import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { useEffect, useState } from "react";
import { usePaletteHost } from "@/app/commands/usePaletteHost";
import { useViewerStore } from "@/entities/navigation/viewerStore";
import { countFileFilters } from "@/entities/folder/query";
import * as audioEditApi from "@/features/editing/audio/api/audioEdit";
import * as imageEditApi from "@/features/editing/image/api/imageEdit";
import * as imageFillApi from "@/features/editing/image/imageFill";
import * as videoEditApi from "@/features/editing/video/api/videoEdit";
import { useNotify } from "@/shared/notifications/notifications";
import type { CaptionSaveResponse, GalleryItem } from "@/shared/types";
import { HOME_PATH, homeFolder } from "@/test/fixtures";
import { makeItem } from "@/test/galleryItemDialog";
import { stubImageElement } from "@/test/imageElement";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithProviders } from "@/test/renderWithProviders";
import { stubVideoElement } from "@/test/videoElement";
import { GalleryItemDialog } from "@/workspaces/library/GalleryItemDialog";

vi.mock("@/shared/lib/defer", () => ({
  deferNonCriticalWork: (callback: () => void) => {
    callback();
    return () => {};
  },
}));

const noop = () => {};
const EMPTY_FILE_COUNTS = countFileFilters([]);

function PaletteHostHarness({ onUndo }: { onUndo: () => Promise<boolean> }) {
  const notify = useNotify();

  useEffect(() => {
    notify({ variant: "success", message: "Moved 1 file.", undo: onUndo });
  }, [notify, onUndo]);

  usePaletteHost({
    folder: homeFolder,
    folderNotFound: false,
    navigateTo: noop,
    refreshFolder: noop,
    onCreateFolder: noop,
    panel: {
      job: null,
      queuedJobs: [],
      workflows: {
        workflows: [],
        startingWorkflow: null,
        onRunWorkflow: noop,
        onEditWorkflows: noop,
      },
      startContext: {
        hasFolder: true,
        starting: false,
        itemCount: 1,
        availability: {
          syspromptApplies: false,
          hasCaptionBackup: false,
          comfyRunPresetsAvailable: false,
          comfyShowcasePresetsAvailable: false,
        },
      },
      onEditSysprompt: noop,
      onRequestStart: noop,
      cancellingJob: false,
      onCancelJob: noop,
      onShowJobs: noop,
    },
    selection: {
      busy: false,
      deleting: false,
      transferring: null,
      openDeleteConfirm: noop,
      openDeleteConfirmFor: noop,
      notifyCopyCaptionFailed: noop,
      startTransfer: noop,
      startTransferFor: noop,
    },
    selectedCount: 0,
    selectionMode: false,
    visibleCount: 1,
    onSelectAll: noop,
    onInvertSelection: noop,
    sidecarSweep: {
      counts: { issue: 0, duplicate: 0, quality: 0, empty_caption: 0 },
      busy: false,
      openSweep: noop,
    },
    settleAllCandidates: {
      count: 0,
      fromSelection: false,
      busy: false,
      openConfirm: noop,
    },
    filters: {
      hasActiveFilters: false,
      mediaType: "all",
      caption: "all",
      file: "all",
      counts: {
        mediaType: { all: 1, image: 1, video: 0, audio: 0 },
        caption: { all: 1, captioned: 1, issue: 0, uncaptioned: 0 },
        file: EMPTY_FILE_COUNTS,
      },
      onSelectMediaType: noop,
      onSelectCaption: noop,
      onSelectFile: noop,
      onReset: noop,
    },
    onOpenSettings: noop,
    onOpenSettingsPage: noop,
    onOpenShortcuts: noop,
    displayMode: "large",
    onDisplayModeChange: noop,
    sort: "name-asc",
    onSortChange: noop,
    onToggleSidebar: noop,
    onShowStats: noop,
    onSearchGallery: noop,
  });

  return null;
}

function ViewerHarness({
  item,
  initialFocusView = false,
  onUndo,
  showInspector = true,
}: {
  item: GalleryItem;
  initialFocusView?: boolean;
  onUndo: () => Promise<boolean>;
  showInspector?: boolean;
}) {
  const [focusView, setFocusView] = useState(initialFocusView);
  const setEditExpanded = useViewerStore((state) => state.setEditExpanded);

  // PaletteHost mounts before LibraryInspectorHost in AppContent, so its window listener runs first.
  return (
    <>
      <PaletteHostHarness onUndo={onUndo} />
      {showInspector && (
        <GalleryItemDialog
          items={[item]}
          index={0}
          currentFolder={HOME_PATH}
          focusView={focusView}
          onFocusViewChange={setFocusView}
          onEditExpandedChange={setEditExpanded}
          onClose={noop}
          onPrevious={noop}
          onNext={noop}
          onCaptionSaved={vi.fn<(path: string, update: CaptionSaveResponse) => void>()}
        />
      )}
    </>
  );
}

describe("usePaletteHost global Ctrl+Z vs inline Quick Media Editors", () => {
  let restoreImage: (() => void) | undefined;
  let restoreVideo: (() => void) | undefined;

  beforeEach(() => {
    installMockBackend();
    restoreImage = stubImageElement({ width: 1920, height: 1080 });
    restoreVideo = stubVideoElement({ duration: 12, width: 1920, height: 1080 });
    vi.spyOn(imageEditApi, "fetchImageEditState").mockResolvedValue({
      path: `${HOME_PATH}\\sunset.png`,
      has_backup: false,
      spec: null,
    });
    vi.spyOn(imageFillApi, "fetchFillPresets").mockResolvedValue({
      presets: [
        { preset: "fast", available: true, reason: null },
        { preset: "quality", available: true, reason: null },
      ],
    });
    vi.spyOn(videoEditApi, "fetchVideoEditState").mockResolvedValue({
      path: `${HOME_PATH}\\clip.mp4`,
      has_backup: false,
      spec: null,
    });
    vi.spyOn(audioEditApi, "fetchAudioEditState").mockResolvedValue({
      path: `${HOME_PATH}\\voice.wav`,
      has_backup: false,
      duration: 8,
      spec: null,
    });
  });

  afterEach(() => {
    restoreImage?.();
    restoreVideo?.();
    restoreImage = undefined;
    restoreVideo = undefined;
  });

  it("routes Ctrl+Z and Ctrl+Y/Ctrl+Shift+Z to the inline Quick Image Editor instead of gallery undo", async () => {
    const user = userEvent.setup();
    const galleryUndo = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);

    renderWithProviders(<ViewerHarness item={makeItem("sunset.png")} onUndo={galleryUndo} />);

    const docked = await screen.findByRole("complementary", { name: "Viewing sunset.png" });
    await user.click(within(docked).getByRole("button", { name: "Edit sunset.png" }));
    const editor = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
    fireEvent.load(editor.querySelector("img")!);

    await user.click(within(editor).getByRole("button", { name: "Rotate right" }));
    expect(within(editor).getByRole("button", { name: "Apply" })).toBeEnabled();

    await user.keyboard("{Control>}z{/Control}");
    expect(galleryUndo).not.toHaveBeenCalled();
    expect(within(editor).getByRole("button", { name: "Apply" })).toBeDisabled();

    await user.keyboard("{Control>}y{/Control}");
    expect(galleryUndo).not.toHaveBeenCalled();
    expect(within(editor).getByRole("button", { name: "Apply" })).toBeEnabled();

    await user.keyboard("{Control>}z{/Control}");
    expect(within(editor).getByRole("button", { name: "Apply" })).toBeDisabled();
    await user.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
    expect(galleryUndo).not.toHaveBeenCalled();
    expect(within(editor).getByRole("button", { name: "Apply" })).toBeEnabled();

    // Exiting the editor restores gallery Ctrl+Z.
    await user.keyboard("{Control>}z{/Control}");
    await user.click(within(editor).getByRole("button", { name: "Close" }));
    await screen.findByRole("complementary", { name: "Viewing sunset.png" });

    await user.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(galleryUndo).toHaveBeenCalledOnce());
  });

  it("keeps Ctrl+Z out of gallery undo inside Quick Image Fill with and without strokes", async () => {
    const captured = new Set<Element>();
    Element.prototype.setPointerCapture = function (this: Element) {
      captured.add(this);
    };
    Element.prototype.releasePointerCapture = function (this: Element) {
      captured.delete(this);
    };
    Element.prototype.hasPointerCapture = function (this: Element) {
      return captured.has(this);
    };

    const user = userEvent.setup();
    const galleryUndo = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);

    renderWithProviders(<ViewerHarness item={makeItem("sunset.png")} onUndo={galleryUndo} />);

    const docked = await screen.findByRole("complementary", { name: "Viewing sunset.png" });
    await user.click(within(docked).getByRole("button", { name: "Edit sunset.png" }));
    const editor = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
    fireEvent.load(editor.querySelector("img")!);

    const fillTab = within(editor).getByRole("tab", { name: "Fill" });
    await waitFor(() => expect(fillTab).toBeEnabled());
    await user.click(fillTab);

    // Zero strokes: Ctrl+Z must still not fire gallery undo.
    await user.keyboard("{Control>}z{/Control}");
    expect(galleryUndo).not.toHaveBeenCalled();

    // With a stroke painted: Ctrl+Z undoes the stroke, not the gallery.
    const overlay = await within(editor).findByTestId("fill-overlay");
    fireEvent.pointerDown(overlay, { pointerId: 1, button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerUp(overlay, { pointerId: 1 });
    await waitFor(() =>
      expect(within(editor).getByRole("button", { name: "Undo stroke" })).toBeEnabled(),
    );

    await user.keyboard("{Control>}z{/Control}");
    expect(galleryUndo).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(within(editor).getByRole("button", { name: "Undo stroke" })).toBeDisabled(),
    );
  });

  it("routes Ctrl+Z to the inline Quick Video Editor instead of gallery undo", async () => {
    const user = userEvent.setup();
    const galleryUndo = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);
    const clip = makeItem("clip.mp4", { file: { media_type: "video" } });

    renderWithProviders(<ViewerHarness item={clip} onUndo={galleryUndo} />);

    const docked = await screen.findByRole("complementary", { name: "Viewing clip.mp4" });
    fireEvent.loadedMetadata(docked.querySelector("video")!);
    await user.click(within(docked).getByRole("button", { name: "Edit clip.mp4" }));
    const editor = await screen.findByRole("dialog", { name: "Viewing clip.mp4" });
    fireEvent.loadedMetadata(editor.querySelector("video")!);

    const speedTab = within(editor).getByRole("tab", { name: /^Speed/ });
    await waitFor(() => expect(speedTab).toBeEnabled());
    await user.click(speedTab);
    fireEvent.change(within(editor).getByRole("slider", { name: "Speed" }), {
      target: { value: "2" },
    });
    expect(within(editor).getByRole("button", { name: "Apply" })).toBeEnabled();

    await user.keyboard("{Control>}z{/Control}");
    expect(galleryUndo).not.toHaveBeenCalled();
    expect(within(editor).getByRole("button", { name: "Apply" })).toBeDisabled();
  });

  it("routes Ctrl+Z to the inline Quick Audio Editor instead of gallery undo", async () => {
    const user = userEvent.setup();
    const galleryUndo = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);
    const clip = makeItem("voice.wav", { file: { media_type: "audio" } });

    renderWithProviders(<ViewerHarness item={clip} onUndo={galleryUndo} />);

    const docked = await screen.findByRole("complementary", { name: "Viewing voice.wav" });
    await user.click(within(docked).getByRole("button", { name: "Edit voice.wav" }));
    const editor = await screen.findByRole("dialog", { name: "Viewing voice.wav" });

    const fadesTab = within(editor).getByRole("tab", { name: "Fades" });
    await waitFor(() => expect(fadesTab).toBeEnabled());
    await user.click(fadesTab);
    fireEvent.change(within(editor).getByRole("slider", { name: "Fade out" }), {
      target: { value: "2" },
    });
    expect(within(editor).getByRole("button", { name: "Apply" })).toBeEnabled();

    await user.keyboard("{Control>}z{/Control}");
    expect(galleryUndo).not.toHaveBeenCalled();
    expect(within(editor).getByRole("button", { name: "Apply" })).toBeDisabled();
  });

  it("preserves gallery Ctrl+Z when the Inspector is closed, docked, or in Focus view", async () => {
    const user = userEvent.setup();

    // 1. Inspector closed.
    const undoClosed = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);
    const first = renderWithProviders(
      <ViewerHarness item={makeItem("sunset.png")} onUndo={undoClosed} showInspector={false} />,
    );
    await user.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(undoClosed).toHaveBeenCalledOnce());
    first.unmount();

    // 2. Docked Inspector open in non-edit view mode.
    const undoDocked = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);
    const second = renderWithProviders(
      <ViewerHarness item={makeItem("sunset.png")} onUndo={undoDocked} initialFocusView={false} />,
    );
    await screen.findByRole("complementary", { name: "Viewing sunset.png" });
    await user.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(undoDocked).toHaveBeenCalledOnce());
    second.unmount();

    // 3. Workspace Focus view open in non-edit view mode.
    const undoFocus = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);
    renderWithProviders(
      <ViewerHarness item={makeItem("sunset.png")} onUndo={undoFocus} initialFocusView />,
    );
    await screen.findByRole("dialog", { name: "Viewing sunset.png" });
    await user.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(undoFocus).toHaveBeenCalledOnce());
  });
});
