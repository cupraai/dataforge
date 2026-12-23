import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import * as foldersApi from "@/features/folder/api/folders";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithProviders } from "@/test/renderWithProviders";
import { DeleteFilesDialog } from "./DeleteFilesDialog";

function renderDialog(paths: string[], { fileName = "", trash = true } = {}) {
  installMockBackend();
  const asked = vi
    .spyOn(foldersApi, "fetchFolderTrash")
    .mockResolvedValue({ deletes_to_trash: trash });
  renderWithProviders(
    <DeleteFilesDialog
      paths={paths}
      fileName={fileName || undefined}
      onConfirm={vi.fn<() => void>()}
      onCancel={vi.fn<() => void>()}
    />,
  );
  return { dialog: screen.getByRole("alertdialog"), asked };
}

const photo = (name: string) => `C:\\Photos\\${name}.png`;

describe("DeleteFilesDialog", () => {
  it("counts the files, shows the first four and says what goes with them", async () => {
    const { dialog, asked } = renderDialog(["a", "b", "c", "d", "e"].map(photo));

    expect(dialog).toHaveAccessibleName("Delete 5 files?");
    expect(dialog.querySelectorAll("img")).toHaveLength(4);
    expect(dialog).toHaveTextContent("Captions, findings and kept originals go with them.");
    expect(await screen.findByText(/You can undo this/)).toBeInTheDocument();
    expect(asked).toHaveBeenCalledExactlyOnceWith(["C:\\Photos"], expect.anything());
    expect(screen.getByRole("button", { name: "Delete" })).toHaveClass("button--danger-solid");
  });

  it("promises no undo on a drive without a trash", async () => {
    renderDialog([photo("a")], { trash: false });

    expect(await screen.findByText(/so this cannot be undone/)).toBeInTheDocument();
    expect(screen.queryByText(/You can undo this/)).not.toBeInTheDocument();
  });

  it("names a single file, and stands in for one without a picture", () => {
    const { dialog } = renderDialog(["C:\\Photos\\voice.wav"], { fileName: "voice.wav" });

    expect(dialog).toHaveAccessibleName("Delete 1 file?");
    expect(screen.getByText("voice.wav")).toBeInTheDocument();
    fireEvent.error(dialog.querySelector("img")!);
    expect(dialog.querySelector(".delete-files__picture svg")).toBeInTheDocument();
  });
});
