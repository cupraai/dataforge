import { act, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type * as MediaApi from "@/entities/asset/api/media";
import { openMediaInViewer, renameMedia } from "@/entities/asset/api/media";
import type { WorkspaceAction } from "@/shared/hooks/useWorkspaceTransitions";
import { OverlayHost } from "@/shared/overlays/OverlayHost";
import { AppProviders } from "@/test/AppProviders";
import { HOME_PATH } from "@/test/fixtures";
import { makeItem } from "@/test/galleryItemDialog";
import { installMockBackend } from "@/test/mockBackend";
import type { GalleryCardAction, GalleryItem } from "@/shared/types";
import { useGalleryCardActions } from "./useGalleryCardActions";

vi.mock("@/entities/asset/api/media", async (importOriginal) => ({
  ...(await importOriginal<typeof MediaApi>()),
  openMediaInViewer: vi.fn<typeof openMediaInViewer>(),
  renameMedia: vi.fn<typeof renameMedia>(),
}));

const viewerMock = vi.mocked(openMediaInViewer);
const renameMock = vi.mocked(renameMedia);

const ITEM = makeItem("photo.png");

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <AppProviders>
      {children}
      <OverlayHost />
    </AppProviders>
  );
}

function handlers() {
  return {
    openItem: vi.fn<(path: string, mode?: "edit" | "frame") => void>(),
    openInVideoEditor: vi.fn<(path: string) => void>(),
    startTransferFor: vi.fn<(path: string, mode: "move" | "copy") => void>(),
    openDeleteConfirmFor: vi.fn<(path: string) => void>(),
    onResolveIssue: vi.fn<(item: GalleryItem) => void>(),
    onReviewCandidate: vi.fn<(item: GalleryItem) => void>(),
    onResolveDuplicate: vi.fn<(item: GalleryItem) => void>(),
    onReviewQuality: vi.fn<(item: GalleryItem) => void>(),
    onRenamed: vi.fn<(path: string, renamedPath: string) => void>(),
    onToggleStar: vi.fn<(item: GalleryItem) => void>(),
  };
}

function renderActions(
  requestTransition: (action: WorkspaceAction) => Promise<void> = async (action) => {
    await action();
  },
) {
  const options = handlers();
  const hook = renderHook(
    (current: ReturnType<typeof handlers>) =>
      useGalleryCardActions({ requestTransition, ...current }),
    { wrapper: Wrapper, initialProps: options },
  );
  return { ...hook, options };
}

beforeEach(() => {
  installMockBackend();
});

describe("useGalleryCardActions", () => {
  beforeEach(() => {
    viewerMock.mockReset().mockResolvedValue(undefined as never);
    renameMock.mockReset();
  });

  it("opens the image preview without waiting for a transition", () => {
    const requestTransition = vi.fn<(action: WorkspaceAction) => Promise<void>>(async (action) => {
      await action();
    });
    const { result } = renderActions(requestTransition);

    act(() => result.current.run("open_in_image_preview", ITEM));

    expect(viewerMock).toHaveBeenCalledWith(ITEM.file.path);
    expect(requestTransition).not.toHaveBeenCalled();
  });

  it("stars a card without waiting for a transition", () => {
    const requestTransition = vi.fn<(action: WorkspaceAction) => Promise<void>>(async (action) => {
      await action();
    });
    const { result, options } = renderActions(requestTransition);

    act(() => result.current.run("star", ITEM));

    expect(options.onToggleStar).toHaveBeenCalledWith(ITEM);
    expect(requestTransition).not.toHaveBeenCalled();
  });

  it("hands file and review actions to their handlers after transitioning", async () => {
    const { result, options } = renderActions();
    const cases: Array<[GalleryCardAction, () => void]> = [
      [
        "open_in_video_editor",
        () => expect(options.openInVideoEditor).toHaveBeenCalledWith(ITEM.file.path),
      ],
      [
        "copy_file",
        () => expect(options.startTransferFor).toHaveBeenCalledWith(ITEM.file.path, "copy"),
      ],
      [
        "move_file",
        () => expect(options.startTransferFor).toHaveBeenCalledWith(ITEM.file.path, "move"),
      ],
      ["resolve_issue", () => expect(options.onResolveIssue).toHaveBeenCalledWith(ITEM)],
      ["review_candidate", () => expect(options.onReviewCandidate).toHaveBeenCalledWith(ITEM)],
      ["resolve_duplicate", () => expect(options.onResolveDuplicate).toHaveBeenCalledWith(ITEM)],
      ["review_quality", () => expect(options.onReviewQuality).toHaveBeenCalledWith(ITEM)],
      ["delete", () => expect(options.openDeleteConfirmFor).toHaveBeenCalledWith(ITEM.file.path)],
    ];

    for (const [action, check] of cases) {
      await act(async () => {
        result.current.run(action, ITEM);
      });
      check();
    }
  });

  it("opens Edit and Save frame through the item viewer", () => {
    const { result, options } = renderActions();

    act(() => result.current.run("edit", ITEM));
    act(() => result.current.run("save_frame", ITEM));

    expect(options.openItem).toHaveBeenNthCalledWith(1, ITEM.file.path, "edit");
    expect(options.openItem).toHaveBeenNthCalledWith(2, ITEM.file.path, "frame");
  });

  it("says when the image preview would not open", async () => {
    viewerMock.mockRejectedValue(new Error("No viewer"));
    const { result } = renderActions();

    act(() => result.current.run("open_in_image_preview", ITEM));

    expect(await screen.findByText("No viewer")).toBeInTheDocument();
  });

  it("opens Rename only after the transition", async () => {
    let release: WorkspaceAction = () => {};
    const { result } = renderActions(async (next) => {
      release = next;
    });

    act(() => result.current.run("rename_file", ITEM));
    await act(async () => {});
    expect(screen.queryByRole("dialog", { name: "Rename file" })).not.toBeInTheDocument();

    await act(async () => {
      await release();
    });
    expect(screen.getByRole("dialog", { name: "Rename file" })).toBeInTheDocument();
    expect(screen.getByRole("textbox")).toHaveValue("photo");
  });

  it("renames the card's file and reports where it went", async () => {
    const user = userEvent.setup();
    const renamed = `${HOME_PATH}\\lake.png`;
    renameMock.mockResolvedValue({ destination: renamed } as never);
    const { result, options } = renderActions();

    act(() => result.current.run("rename_file", ITEM));
    const input = await screen.findByRole("textbox");
    await user.clear(input);
    await user.type(input, "lake");
    await user.click(screen.getByRole("button", { name: "Rename" }));

    await waitFor(() => expect(options.onRenamed).toHaveBeenCalledWith(ITEM.file.path, renamed));
    expect(renameMock).toHaveBeenCalledWith(ITEM.file.path, "lake");
    expect(screen.queryByRole("dialog", { name: "Rename file" })).not.toBeInTheDocument();
  });

  it("keeps Rename open with the reason when it fails", async () => {
    const user = userEvent.setup();
    renameMock.mockRejectedValue(new Error("Name taken"));
    const { result, options } = renderActions();

    act(() => result.current.run("rename_file", ITEM));
    const input = await screen.findByRole("textbox");
    await user.clear(input);
    await user.type(input, "lake");
    await user.click(screen.getByRole("button", { name: "Rename" }));

    expect(await screen.findByText("Name taken")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Rename" })).toBeEnabled();
    expect(options.onRenamed).not.toHaveBeenCalled();
  });

  it("forgets the last failure when Rename opens again", async () => {
    const user = userEvent.setup();
    renameMock.mockRejectedValue(new Error("Name taken"));
    const { result } = renderActions();

    act(() => result.current.run("rename_file", ITEM));
    const input = await screen.findByRole("textbox");
    await user.clear(input);
    await user.type(input, "lake");
    await user.click(screen.getByRole("button", { name: "Rename" }));
    expect(await screen.findByText("Name taken")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(await screen.findByRole("button", { name: /discard/i }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Rename file" })).not.toBeInTheDocument(),
    );

    act(() => result.current.run("rename_file", ITEM));
    await screen.findByRole("dialog", { name: "Rename file" });
    expect(screen.queryByText("Name taken")).not.toBeInTheDocument();
  });
});
