import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import * as foldersApi from "@/entities/folder/api/folders";
import { clearRecentFolders, touchRecentFolder } from "@/entities/folder/folderPreferences";
import { ApiError } from "@/shared/api/http";
import { stubDialogClock } from "@/test/dialogClock";
import { EMPTY_PATH, HOME_PATH, VACATION_PATH } from "@/test/fixtures";
import { pickSubfolder } from "@/test/folderPicker";
import { installMockBackend, type MockBackendOptions } from "@/test/mockBackend";
import { renderWithProviders } from "@/test/renderWithProviders";
import { TransferMediaDialog } from "./TransferMediaDialog";

type Props = Parameters<typeof TransferMediaDialog>[0];

function renderDialog(props: Partial<Props> = {}) {
  const user = userEvent.setup();
  const onClose = vi.fn<() => void>();
  const onSelectDestination = vi.fn<Props["onSelectDestination"]>();
  renderWithProviders(
    <TransferMediaDialog
      mode="move"
      currentFolder={HOME_PATH}
      count={1}
      onClose={onClose}
      onSelectDestination={onSelectDestination}
      {...props}
    />,
  );
  const picker = screen.getByRole("dialog");
  const folders = within(picker).getByRole("region", { name: "Folders" });
  const places = within(picker).getByRole("navigation", { name: "Places" });
  const trail = within(picker).getByRole("navigation", { name: "Folder path" });
  return { user, onClose, onSelectDestination, picker, folders, places, trail };
}

const folderRow = (container: HTMLElement, name: RegExp) =>
  within(container).findByRole("button", { name });

describe("TransferMediaDialog", () => {
  beforeEach(() => {
    clearRecentFolders();
    installMockBackend();
  });

  it("opens inside the current folder and blocks transferring to the same folder", async () => {
    const { picker, folders } = renderDialog({ count: 3 });

    expect(await folderRow(folders, /^Empty/)).toBeInTheDocument();
    expect(await folderRow(folders, /^Vacation/)).toBeInTheDocument();
    expect(within(picker).queryByText(/this folder/i)).not.toBeInTheDocument();
    expect(within(picker).getByText(/Files are already in/)).toHaveTextContent(
      "Files are already in Photos",
    );
    expect(within(picker).getByRole("button", { name: "Move here" })).toBeDisabled();
  });

  it("opens a subfolder on click, updates the destination, and switches cleanly to copy", async () => {
    const { user, picker, onSelectDestination } = renderDialog({ count: 3 });
    expect(picker).toHaveAccessibleName("Move 3 files");

    await pickSubfolder(user, picker, "Vacation");
    expect(within(picker).getByText(/Move to/)).toHaveTextContent("Move to Vacation");

    await user.click(within(picker).getByRole("radio", { name: "Copy" }));
    expect(picker).toHaveAccessibleName("Copy 3 files");
    expect(within(picker).getByText(/Copy to/)).toHaveTextContent("Copy to Vacation");

    await user.click(within(picker).getByRole("button", { name: "Copy here" }));
    expect(onSelectDestination).toHaveBeenCalledExactlyOnceWith("copy", VACATION_PATH);
  });

  it("goes up via the parent button and breadcrumbs and marks the source folder without disabling it", async () => {
    const { user, picker, folders, trail, onSelectDestination } = renderDialog({ count: 2 });

    await user.click(within(picker).getByRole("button", { name: "Up to C:" }));
    const sourceRow = await folderRow(folders, /^Photos/);
    expect(sourceRow).toBeEnabled();
    expect(sourceRow).toHaveTextContent("Files are here");
    expect(within(picker).getByRole("button", { name: "Move here" })).toBeEnabled();
    expect(within(picker).getByText(/Move to/)).toHaveTextContent("Move to C:");

    // Clicking the source folder opens it so its subfolders remain reachable.
    await user.click(sourceRow);
    expect(await folderRow(folders, /^Vacation/)).toBeInTheDocument();
    expect(within(picker).getByRole("button", { name: "Move here" })).toBeDisabled();

    await user.click(within(trail).getByRole("button", { name: "C:" }));
    await user.click(within(picker).getByRole("button", { name: "Move here" }));
    expect(onSelectDestination).toHaveBeenCalledExactlyOnceWith("move", "C:\\");
  });

  it("jumps directly to favorites, recent folders, and drives from Places", async () => {
    const options: MockBackendOptions = { folderFavorites: [VACATION_PATH] };
    installMockBackend(options);
    touchRecentFolder(HOME_PATH);
    touchRecentFolder(EMPTY_PATH);

    const { user, picker, places, onSelectDestination } = renderDialog();

    const favButton = await within(places).findByRole("button", { name: "Vacation" });
    const recentButton = within(places).getByRole("button", { name: "Empty" });
    const driveButton = await within(places).findByRole("button", { name: "C:" });

    // The source folder is omitted from Recent when not favorited.
    expect(within(places).queryByRole("button", { name: "Photos" })).not.toBeInTheDocument();

    await user.click(recentButton);
    expect(within(picker).getByText(/Move to/)).toHaveTextContent("Move to Empty");

    await user.click(driveButton);
    expect(within(picker).getByText(/Move to/)).toHaveTextContent("Move to C:");

    await user.click(favButton);
    expect(within(picker).getByText(/Move to/)).toHaveTextContent("Move to Vacation");
    await user.click(within(picker).getByRole("button", { name: "Move here" }));
    expect(onSelectDestination).toHaveBeenCalledExactlyOnceWith("move", VACATION_PATH);
  });

  it("steps through folders with arrow keys, returns focus on ArrowLeft, and submits on Enter", async () => {
    const { passOpenGrace } = stubDialogClock();
    const { user, folders, onSelectDestination } = renderDialog();
    passOpenGrace();

    const emptyRow = await folderRow(folders, /^Empty/);
    emptyRow.focus();

    await user.keyboard("{ArrowDown}");
    const vacationRow = await folderRow(folders, /^Vacation/);
    expect(vacationRow).toHaveFocus();

    await user.keyboard("{ArrowRight}");
    expect(await within(folders).findByText("No subfolders")).toBeInTheDocument();
    await waitFor(() => expect(folders).toHaveFocus());

    // Going back up restores focus to the folder we just left.
    await user.keyboard("{ArrowLeft}");
    await waitFor(async () => expect(await folderRow(folders, /^Vacation/)).toHaveFocus());

    // Enter opens a leaf folder; pressing Enter again confirms the destination.
    await user.keyboard("{Enter}");
    expect(await within(folders).findByText("No subfolders")).toBeInTheDocument();
    await waitFor(() => expect(folders).toHaveFocus());
    expect(onSelectDestination).not.toHaveBeenCalled();

    await user.keyboard("{Enter}");
    expect(onSelectDestination).toHaveBeenCalledExactlyOnceWith("move", VACATION_PATH);
  });

  it("creates a new subfolder inside the open folder and opens it as the destination", async () => {
    const { user, picker, onSelectDestination } = renderDialog();
    await folderRow(within(picker).getByRole("region", { name: "Folders" }), /^Empty/);

    await user.click(within(picker).getByRole("button", { name: "New folder in Photos" }));
    const name = within(picker).getByRole("textbox", { name: "Name of the new folder" });
    await user.type(name, "a:b{Enter}");
    expect(await within(picker).findByRole("alert")).toHaveTextContent("Invalid folder name");

    await user.clear(name);
    await user.type(name, "Keep{Enter}");

    await waitFor(() =>
      expect(within(picker).getByText(/Move to/)).toHaveTextContent("Move to Keep"),
    );
    await user.click(within(picker).getByRole("button", { name: "Move here" }));
    expect(onSelectDestination).toHaveBeenCalledExactlyOnceWith("move", `${HOME_PATH}\\Keep`);
  });

  it("closes immediately on Cancel after browsing without asking to discard changes", async () => {
    const { user, picker, onClose } = renderDialog();

    await pickSubfolder(user, picker, "Vacation");
    await user.click(within(picker).getByRole("button", { name: "Cancel" }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("shows why a folder cannot be listed, disables confirm, and keeps recovery controls open", async () => {
    vi.spyOn(foldersApi, "fetchFolderChildren").mockImplementation(async (path) => {
      if (path === VACATION_PATH) throw new ApiError(403, "Access is denied");
      return {
        folder: HOME_PATH,
        children: [{ name: "Vacation", path: VACATION_PATH, hidden: false }],
      };
    });
    const { user, picker, folders } = renderDialog();

    await user.click(await folderRow(folders, /^Vacation/));
    expect(await within(picker).findByRole("alert")).toHaveTextContent("Access is denied");
    expect(within(picker).getByRole("button", { name: "Move here" })).toBeDisabled();
    expect(within(picker).queryByRole("button", { name: /^New folder/ })).not.toBeInTheDocument();

    await user.click(within(folders).getByRole("button", { name: "Go up to Photos" }));
    expect(await folderRow(folders, /^Vacation/)).toBeInTheDocument();
  });
});
