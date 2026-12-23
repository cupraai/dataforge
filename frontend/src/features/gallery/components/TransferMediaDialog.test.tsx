import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import * as foldersApi from "@/features/folder/api/folders";
import { ApiError } from "@/shared/api/http";
import { HOME_PATH, VACATION_PATH } from "@/test/fixtures";
import { pickSubfolder } from "@/test/folderPicker";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithProviders } from "@/test/renderWithProviders";
import { TransferMediaDialog } from "./TransferMediaDialog";

type Props = Parameters<typeof TransferMediaDialog>[0];

function renderDialog(props: Partial<Props> = {}) {
  const user = userEvent.setup();
  const onSelectDestination = vi.fn<Props["onSelectDestination"]>();
  renderWithProviders(
    <TransferMediaDialog
      mode="move"
      currentFolder={HOME_PATH}
      count={1}
      onClose={vi.fn<() => void>()}
      onSelectDestination={onSelectDestination}
      {...props}
    />,
  );
  return { user, onSelectDestination, picker: screen.getByRole("dialog") };
}

const row = (name: RegExp) => screen.findByRole("button", { name });

describe("TransferMediaDialog", () => {
  beforeEach(() => {
    installMockBackend();
  });

  it("says how many files it moves, and copies them instead once switched", async () => {
    const { user, picker, onSelectDestination } = renderDialog({ count: 3 });
    expect(picker).toHaveAccessibleName("Move 3 files");

    await user.click(screen.getByRole("radio", { name: "Copy" }));
    expect(picker).toHaveAccessibleName("Copy 3 files");
    await pickSubfolder(user, picker, "Vacation");
    await user.click(screen.getByRole("button", { name: "Copy here" }));

    expect(onSelectDestination).toHaveBeenCalledExactlyOnceWith("copy", VACATION_PATH);
  });

  it("opens beside the current folder, which is no place to put its own files", async () => {
    renderDialog();

    expect(await row(/^Photos/)).toBeDisabled();
    expect(await row(/^Photos/)).toHaveTextContent("current");
    expect(screen.getByRole("button", { name: "Move here" })).toBeDisabled();
  });

  it("leads down by the arrow of a row and up by the path above", async () => {
    const { user } = renderDialog();

    await user.click(await screen.findByRole("button", { name: "Open Photos" }));
    expect(await row(/^Vacation/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "C:" }));
    expect(await screen.findByRole("button", { name: "Open Photos" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "All drives" }));
    expect(await row(/^Home/)).toBeInTheDocument();
  });

  it("walks the rows with the arrow keys and submits the picked one with Enter", async () => {
    const { user, onSelectDestination } = renderDialog();
    await user.click(await screen.findByRole("button", { name: "Open Photos" }));
    (await row(/^Empty/)).focus();

    await user.keyboard("{ArrowDown}");
    expect(await row(/^Vacation/)).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(await row(/^Vacation/)).toHaveAttribute("aria-pressed", "true");
    expect(onSelectDestination).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");

    expect(onSelectDestination).toHaveBeenCalledExactlyOnceWith("move", VACATION_PATH);
  });

  it("goes a level up with the left arrow and keeps the focus in the list", async () => {
    const { user } = renderDialog({ currentFolder: VACATION_PATH });
    (await row(/^Empty/)).focus();

    await user.keyboard("{ArrowLeft}");

    await screen.findByRole("button", { name: "Open Photos" });
    await waitFor(() =>
      expect(document.activeElement?.closest(".folder-picker__list")).not.toBeNull(),
    );
  });

  it("makes a new folder in place and picks it", async () => {
    const { user, onSelectDestination } = renderDialog({ currentFolder: VACATION_PATH });
    await row(/^Empty/);

    await user.click(screen.getByRole("button", { name: "New folder here" }));
    const name = screen.getByRole("textbox", { name: "Name of the new folder" });
    await user.type(name, "a:b{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid folder name");
    await user.clear(name);
    await user.type(name, "Keep{Enter}");

    expect(await row(/^Keep/)).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Move here" }));
    expect(onSelectDestination).toHaveBeenCalledWith("move", `${HOME_PATH}\\Keep`);
  });

  it("says why a folder cannot be listed, with the way up still open", async () => {
    vi.spyOn(foldersApi, "fetchFolderChildren").mockRejectedValue(
      new ApiError(403, "Access is denied"),
    );
    const { picker } = renderDialog();

    expect(await within(picker).findByRole("alert")).toHaveTextContent("Access is denied");
    expect(screen.getByRole("button", { name: "All drives" })).toBeEnabled();
  });
});
