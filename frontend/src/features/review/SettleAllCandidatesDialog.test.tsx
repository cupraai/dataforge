import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { resetScrollLockManagerForTests } from "@/shared/hooks/scrollLockManager";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithProviders } from "@/test/renderWithProviders";
import {
  SettleAllCandidatesDialog,
  type SettleAllCandidatesDialogProps,
} from "./SettleAllCandidatesDialog";

function renderDialog(overrides: Partial<SettleAllCandidatesDialogProps> = {}) {
  const props: SettleAllCandidatesDialogProps = {
    action: "accept",
    folderPath: "C:\\Photos",
    scope: {
      itemCount: 12,
      folderLabel: "Photos",
      kind: "folder" as const,
      note: "3 of them have a staged candidate.",
    },
    busy: false,
    keepMetadata: true,
    onKeepMetadataChange: vi.fn<(keep: boolean) => void>(),
    onConfirm: vi.fn<() => void>(),
    onCancel: vi.fn<() => void>(),
    ...overrides,
  };
  installMockBackend();
  return { ...renderWithProviders(<SettleAllCandidatesDialog {...props} />), props };
}

describe("SettleAllCandidatesDialog", () => {
  afterEach(() => {
    resetScrollLockManagerForTests();
  });

  it("explains accept mode, toggles metadata, and confirms or cancels", async () => {
    const user = userEvent.setup();
    const { props, unmount } = renderDialog();

    const dialog = screen.getByRole("alertdialog", { name: "Accept all staged candidates?" });
    expect(dialog).toHaveTextContent("All 12 files in Photos");
    expect(dialog).toHaveTextContent("3 of them have a staged candidate.");
    expect(dialog).toHaveTextContent("No backup is kept, so this cannot be undone.");
    expect(dialog).toHaveTextContent(
      "An unreverted edit is discarded too, making the candidate the new original.",
    );

    const keep = screen.getByRole("checkbox", { name: "Keep original metadata" });
    expect(keep).toBeChecked();
    await user.click(keep);
    expect(props.onKeepMetadataChange).toHaveBeenCalledWith(false);

    const accept = screen.getByRole("button", { name: "Accept" });
    expect(accept).toHaveClass("button--primary");
    await user.click(accept);
    expect(props.onConfirm).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(props.onCancel).toHaveBeenCalledTimes(1);
    unmount();

    renderDialog({ scope: { itemCount: 2, folderLabel: "Photos", kind: "selected" as const } });
    expect(
      screen.getByRole("alertdialog", { name: "Accept selected candidates?" }),
    ).toHaveTextContent("2 selected files in Photos");
  });

  it("explains delete mode without a metadata choice and confirms as danger", async () => {
    const user = userEvent.setup();
    const { props, unmount } = renderDialog({ action: "delete" });

    const dialog = screen.getByRole("alertdialog", { name: "Delete all staged candidates?" });
    expect(dialog).toHaveTextContent("All 12 files in Photos");
    expect(dialog).toHaveTextContent("3 of them have a staged candidate.");
    expect(dialog).toHaveTextContent("keeps the files they were made from");
    expect(await screen.findByText(/Candidates are moved to the Trash\./)).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();

    const deleteButton = screen.getByRole("button", { name: "Delete" });
    expect(deleteButton).toHaveClass("button--danger-solid");
    await user.click(deleteButton);
    expect(props.onConfirm).toHaveBeenCalledTimes(1);
    unmount();

    renderDialog({
      action: "delete",
      scope: { itemCount: 2, folderLabel: "Photos", kind: "selected" as const },
    });
    expect(
      screen.getByRole("alertdialog", { name: "Delete selected candidates?" }),
    ).toHaveTextContent("2 selected files in Photos");
  });

  it("hides while closed and disables the confirm button while busy", () => {
    const closed = renderDialog({ action: null });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    closed.unmount();

    const accepting = renderDialog({ busy: true });
    expect(screen.getByRole("button", { name: "Accepting..." })).toBeDisabled();
    accepting.unmount();

    renderDialog({ action: "delete", busy: true });
    expect(screen.getByRole("button", { name: "Deleting..." })).toBeDisabled();
  });
});
