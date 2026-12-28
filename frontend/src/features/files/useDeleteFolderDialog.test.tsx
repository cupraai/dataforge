import { act, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { deleteFolder } from "@/entities/folder/api/folders";
import type * as FoldersApi from "@/entities/folder/api/folders";
import {
  clearRecentFolders,
  readRecentFolderPaths,
  touchRecentFolder,
} from "@/entities/folder/folderPreferences";
import { OverlayHost } from "@/shared/overlays/OverlayHost";
import { AppProviders } from "@/test/AppProviders";
import { installMockBackend } from "@/test/mockBackend";
import { useDeleteFolderDialog } from "./useDeleteFolderDialog";

vi.mock("@/entities/folder/api/folders", async (importOriginal) => ({
  ...(await importOriginal<typeof FoldersApi>()),
  deleteFolder: vi.fn<typeof deleteFolder>(),
}));

const deleteFolderMock = vi.mocked(deleteFolder);

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <AppProviders>
      {children}
      <OverlayHost />
    </AppProviders>
  );
}

function renderDialog({
  enabled = true,
  onDeleted = vi.fn<(parentPath: string) => Promise<void> | void>(),
} = {}) {
  return renderHook(
    () =>
      useDeleteFolderDialog({
        folderPath: "C:\\Photos\\Empty",
        folderLabel: "Empty",
        enabled,
        onDeleted,
      }),
    { wrapper: Wrapper },
  );
}

beforeEach(() => {
  installMockBackend();
});

describe("useDeleteFolderDialog", () => {
  afterEach(() => {
    deleteFolderMock.mockReset();
    clearRecentFolders();
  });

  it("offers nothing to open while the folder is not empty", () => {
    const { result } = renderDialog({ enabled: false });

    expect(result.current.openDialog).toBeUndefined();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("deletes the folder, forgets it, and lands on the parent", async () => {
    const user = userEvent.setup();
    touchRecentFolder("C:\\Photos");
    touchRecentFolder("C:\\Photos\\Empty");
    deleteFolderMock.mockResolvedValue({
      path: "C:\\Photos\\Empty",
      parent: "C:\\Photos",
      deletes_to_trash: true,
    });
    const onDeleted = vi.fn<(parentPath: string) => Promise<void> | void>();
    const { result } = renderDialog({ onDeleted });

    act(() => result.current.openDialog?.());
    const dialog = screen.getByRole("alertdialog", { name: "Delete this folder?" });
    expect(dialog).toHaveTextContent("Empty");

    await user.click(screen.getByRole("button", { name: "Delete" }));

    expect(deleteFolderMock).toHaveBeenCalledWith("C:\\Photos\\Empty");
    expect(onDeleted).toHaveBeenCalledWith("C:\\Photos");
    expect(readRecentFolderPaths()).toEqual(["C:\\Photos"]);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Moved folder Empty to the Trash.");
  });

  it("closes and explains a refusal without leaving the folder", async () => {
    const user = userEvent.setup();
    deleteFolderMock.mockRejectedValue(new Error("Folder is not empty: contains notes.txt"));
    const onDeleted = vi.fn<(parentPath: string) => Promise<void> | void>();
    const { result } = renderDialog({ onDeleted });

    act(() => result.current.openDialog?.());
    await user.click(screen.getByRole("button", { name: "Delete" }));

    expect(onDeleted).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Folder is not empty: contains notes.txt");
  });
});
