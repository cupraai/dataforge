import { act, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type * as MediaApi from "@/entities/asset/api/media";
import {
  deleteSelectedMedia,
  previewMediaTransfer,
  restoreDeletedMedia,
  transferSelectedMedia,
} from "@/entities/asset/api/media";
import { useSelectionStore } from "@/entities/asset/selectionStore";
import { OverlayHost } from "@/shared/overlays/OverlayHost";
import { AppProviders } from "@/test/AppProviders";
import { HOME_PATH, VACATION_PATH } from "@/test/fixtures";
import { pickSubfolder } from "@/test/folderPicker";
import { installMockBackend } from "@/test/mockBackend";
import { useGallerySelectionActions } from "./useGallerySelectionActions";

vi.mock("@/entities/asset/api/media", async (importOriginal) => ({
  ...(await importOriginal<typeof MediaApi>()),
  deleteSelectedMedia: vi.fn<typeof deleteSelectedMedia>(),
  previewMediaTransfer: vi.fn<typeof previewMediaTransfer>(),
  restoreDeletedMedia: vi.fn<typeof restoreDeletedMedia>(),
  transferSelectedMedia: vi.fn<typeof transferSelectedMedia>(),
}));

const deleteMock = vi.mocked(deleteSelectedMedia);
const previewMock = vi.mocked(previewMediaTransfer);
const restoreMock = vi.mocked(restoreDeletedMedia);
const transferMock = vi.mocked(transferSelectedMedia);

const SELECTED = [`${HOME_PATH}\\a.png`, `${HOME_PATH}\\b.png`];
const CARD = `${HOME_PATH}\\c.png`;

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <AppProviders>
      {children}
      <OverlayHost />
    </AppProviders>
  );
}

function renderActions(selected: string[] = SELECTED) {
  const onDeleted = vi.fn<(paths: string[]) => void>();
  const onCopied = vi.fn<() => void>();
  act(() => {
    useSelectionStore.setState({ selectedPaths: new Set(selected) });
  });
  const hook = renderHook(
    () =>
      useGallerySelectionActions({
        currentFolder: HOME_PATH,
        visiblePaths: selected,
        onDeleted,
        onMoved: vi.fn<(paths: string[]) => void>(),
        onCopied,
      }),
    { wrapper: Wrapper },
  );
  return { ...hook, onDeleted, onCopied };
}

beforeEach(() => {
  installMockBackend();
});

describe("useGallerySelectionActions", () => {
  beforeEach(() => {
    deleteMock.mockReset();
    restoreMock.mockReset();
    deleteMock.mockImplementation(async (paths) => ({
      succeeded: [...paths],
      failed: [],
      responses: [],
    }));
  });

  describe("a card's own Move and Copy", () => {
    beforeEach(() => {
      previewMock.mockReset();
      transferMock.mockReset();
    });

    it("opens the picker with nothing selected", async () => {
      const { result } = renderActions([]);

      act(() => result.current.startTransferFor(CARD, "move"));

      const picker = await screen.findByRole("dialog", { name: "Move 1 file" });
      expect(within(picker).getByText("c.png")).toBeInTheDocument();
    });

    it("acts on the card's file, whatever is selected", async () => {
      const user = userEvent.setup();
      previewMock.mockResolvedValue({ eligible: [CARD], conflicts: [], skipped: [] });
      transferMock.mockResolvedValue({
        succeeded: [CARD],
        skipped: [],
        failed: [],
        transferred: [{ source: CARD, destination: `${VACATION_PATH}\\c.png` }],
      });
      const { result } = renderActions();

      act(() => result.current.startTransferFor(CARD, "copy"));
      const picker = await screen.findByRole("dialog", { name: "Copy 1 file" });
      await pickSubfolder(user, picker, "Vacation");
      await user.click(within(picker).getByRole("button", { name: "Copy here" }));

      await waitFor(() =>
        expect(transferMock).toHaveBeenCalledWith("copy", VACATION_PATH, [CARD], false),
      );
      expect(await screen.findByText("Copied c.png to Vacation.")).toBeInTheDocument();
    });

    it("names the file when it cannot go there", async () => {
      const user = userEvent.setup();
      previewMock.mockResolvedValue({ eligible: [], conflicts: [], skipped: [] });
      const { result } = renderActions();

      act(() => result.current.startTransferFor(CARD, "move"));
      const picker = await screen.findByRole("dialog", { name: "Move 1 file" });
      await pickSubfolder(user, picker, "Vacation");
      await user.click(within(picker).getByRole("button", { name: "Move here" }));

      expect(await screen.findByText("c.png cannot be moved to that folder.")).toBeInTheDocument();
    });

    it("hands the transfer back to the selection afterwards", async () => {
      const user = userEvent.setup();
      previewMock.mockResolvedValue({ eligible: [], conflicts: [], skipped: [] });
      const { result } = renderActions();

      act(() => result.current.startTransferFor(CARD, "move"));
      const firstPicker = await screen.findByRole("dialog", { name: "Move 1 file" });
      await user.click(within(firstPicker).getByRole("button", { name: "Cancel" }));

      act(() => result.current.startTransfer("move"));
      const secondPicker = await screen.findByRole("dialog", { name: "Move 2 files" });
      await pickSubfolder(user, secondPicker, "Vacation");
      await user.click(within(secondPicker).getByRole("button", { name: "Move here" }));

      await waitFor(() =>
        expect(previewMock).toHaveBeenCalledWith("move", VACATION_PATH, SELECTED),
      );
    });
  });

  it("says when a card could not copy its caption", async () => {
    const { result } = renderActions();

    act(() => result.current.notifyCopyCaptionFailed());

    expect(await screen.findByText("Could not copy the caption.")).toBeInTheDocument();
  });

  it("offers Undo for what went to the Recycle Bin, restoring each file with its sidecars and star", async () => {
    const caption = CARD.replace(".png", ".txt");
    const starredAt = "2026-01-02T03:04:05+00:00";
    deleteMock.mockResolvedValue({
      succeeded: [CARD],
      failed: [],
      responses: [
        {
          path: CARD,
          deleted: [],
          retained: [],
          recycled: [CARD, caption],
          starred_at: starredAt,
        },
      ],
    });
    restoreMock.mockResolvedValue({ restored: [CARD, caption], missing: [], failed: [] });
    const user = userEvent.setup();
    const { result, onCopied } = renderActions();

    act(() => result.current.openDeleteConfirmFor(CARD));
    const dialog = await screen.findByRole("alertdialog", { name: "Delete 1 file?" });
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await user.click(await screen.findByRole("button", { name: "Undo" }));

    await waitFor(() => expect(restoreMock).toHaveBeenCalledWith([CARD, caption], starredAt));
    await waitFor(() => expect(onCopied).toHaveBeenCalled());
  });

  it("offers no Undo where deletes are permanent", async () => {
    const user = userEvent.setup();
    deleteMock.mockResolvedValue({
      succeeded: [CARD],
      failed: [],
      responses: [{ path: CARD, deleted: [], retained: [], recycled: [] }],
    });
    const { result } = renderActions();

    act(() => result.current.openDeleteConfirmFor(CARD));
    const dialog = await screen.findByRole("alertdialog", { name: "Delete 1 file?" });
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("deletes only a card's own file, whatever is selected", async () => {
    const user = userEvent.setup();
    const { result, onDeleted } = renderActions();

    act(() => result.current.openDeleteConfirmFor(CARD));
    const dialog = await screen.findByRole("alertdialog", { name: "Delete 1 file?" });
    expect(within(dialog).getByText("c.png")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    expect(deleteMock).toHaveBeenCalledWith([CARD]);
    expect(onDeleted).toHaveBeenCalledWith([CARD]);
  });

  it("returns to the selection once a card's confirm is cancelled", async () => {
    const user = userEvent.setup();
    const { result } = renderActions();

    act(() => result.current.openDeleteConfirmFor(CARD));
    const firstDialog = await screen.findByRole("alertdialog", { name: "Delete 1 file?" });
    await user.click(within(firstDialog).getByRole("button", { name: "Cancel" }));

    act(() => result.current.openDeleteConfirm());
    expect(await screen.findByRole("alertdialog", { name: "Delete 2 files?" })).toBeInTheDocument();
  });
});
