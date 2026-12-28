import { useMemo } from "react";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { pickSubfolder } from "@/test/folderPicker";
import { HOME_PATH, VACATION_PATH } from "@/test/fixtures";
import * as mediaApi from "@/entities/asset/api/media";
import { useSelectedPaths, useSelectionStore } from "@/entities/asset/selectionStore";
import {
  acquireScrollLock,
  releaseScrollLock,
  resetScrollLockManagerForTests,
} from "@/shared/hooks/scrollLockManager";
import { OverlayHost } from "@/shared/overlays/OverlayHost";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithProviders } from "@/test/renderWithProviders";
import { useGallerySelectionActions } from "@/workspaces/library/useGallerySelectionActions";
import {
  GallerySelectionControls,
  type GallerySelectionBatchActions,
} from "./GallerySelectionControls";
import type {
  deleteSelectedMedia,
  previewMediaTransfer,
  transferSelectedMedia,
} from "@/entities/asset/api/media";

vi.mock("@/entities/asset/api/media", async (importOriginal) => {
  const actual = await importOriginal<typeof mediaApi>();
  return {
    ...actual,
    deleteSelectedMedia: vi.fn<typeof deleteSelectedMedia>(),
    cleanUpAfterDelete: vi.fn<typeof mediaApi.cleanUpAfterDelete>(),
    transferSelectedMedia: vi.fn<typeof transferSelectedMedia>(),
    previewMediaTransfer: vi.fn<typeof previewMediaTransfer>(),
  };
});

const deleteSelectedMediaMock = vi.mocked(mediaApi.deleteSelectedMedia);
const cleanUpAfterDeleteMock = vi.mocked(mediaApi.cleanUpAfterDelete);
const transferSelectedMediaMock = vi.mocked(mediaApi.transferSelectedMedia);
const previewMediaTransferMock = vi.mocked(mediaApi.previewMediaTransfer);

const SUNSET = `${HOME_PATH}\\sunset.png`;
const BEACH = `${HOME_PATH}\\beach.jpg`;
const BOTH_PATHS = [SUNSET, BEACH] as const;
const BOTH_SELECTED = new Set<string>(BOTH_PATHS);
const noop = () => {};

interface RenderControlsOptions {
  selectedPaths?: ReadonlySet<string>;
  visiblePaths?: readonly string[];
  selectionStarred?: boolean;
  onStarSelection?: () => void;
  onDeleted?: (paths: string[]) => void | Promise<void>;
  onMoved?: (paths: string[]) => void | Promise<void>;
  onCopied?: () => void | Promise<void>;
  invertSelectedPaths?: () => void;
  selectAllPaths?: () => void;
  clearSelectedPaths?: () => void;
}

function ControlsHarness({
  visiblePaths,
  selectionStarred,
  onStarSelection,
  onDeleted = noop,
  onMoved = noop,
  onCopied = noop,
}: {
  visiblePaths: readonly string[];
  selectionStarred?: boolean;
  onStarSelection?: () => void;
  onDeleted?: (paths: string[]) => void | Promise<void>;
  onMoved?: (paths: string[]) => void | Promise<void>;
  onCopied?: () => void | Promise<void>;
}) {
  const selectedPaths = useSelectedPaths();
  const visibleSelectedPaths = useMemo(() => {
    const visible = new Set<string>();
    for (const path of visiblePaths) {
      if (selectedPaths.has(path)) visible.add(path);
    }
    return visible;
  }, [selectedPaths, visiblePaths]);
  const actions = useGallerySelectionActions({
    currentFolder: HOME_PATH,
    visibleSelectedPaths,
    visibleSelectedCount: visibleSelectedPaths.size,
    onDeleted,
    onMoved,
    onCopied,
  });

  return (
    <>
      <GallerySelectionControls
        visiblePaths={visiblePaths}
        actions={actions}
        selectionStarred={selectionStarred}
        onStarSelection={onStarSelection}
      />
      <OverlayHost />
    </>
  );
}

/** Real batch-action dialogs backed by `useSelectionStore` and `OverlayHost`. */
function renderControls(options: RenderControlsOptions = {}, totalCount = 2) {
  const selectedPaths = options.selectedPaths ?? BOTH_SELECTED;
  const visiblePaths = options.visiblePaths ?? BOTH_PATHS.slice(0, totalCount);

  act(() => {
    useSelectionStore.setState({ selectedPaths: new Set(selectedPaths) });
    if (options.selectAllPaths) {
      useSelectionStore.setState({ selectAll: options.selectAllPaths });
    }
    if (options.invertSelectedPaths) {
      useSelectionStore.setState({ invert: options.invertSelectedPaths });
    }
    if (options.clearSelectedPaths) {
      useSelectionStore.setState({ clear: options.clearSelectedPaths });
    }
  });

  return renderWithProviders(
    <ControlsHarness
      visiblePaths={visiblePaths}
      selectionStarred={options.selectionStarred}
      onStarSelection={options.onStarSelection}
      onDeleted={options.onDeleted}
      onMoved={options.onMoved}
      onCopied={options.onCopied}
    />,
  );
}

function pressSelectAll(init: Partial<KeyboardEventInit> = {}): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key: "a",
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  window.dispatchEvent(event);
  return event;
}

function pressDelete(
  key: "Delete" | "Backspace" = "Delete",
  init: Partial<KeyboardEventInit> = {},
  target: EventTarget = window,
): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

describe("GallerySelectionControls", () => {
  beforeEach(() => {
    installMockBackend();
    deleteSelectedMediaMock.mockReset();
    transferSelectedMediaMock.mockReset();
    previewMediaTransferMock.mockReset();
    resetScrollLockManagerForTests();
  });

  afterEach(() => {
    resetScrollLockManagerForTests();
  });

  it("stays hidden in the idle state until a file is selected", () => {
    renderControls({
      selectedPaths: new Set(),
    });

    expect(screen.queryByRole("toolbar", { name: "Selection" })).toBeNull();
  });

  it("shows transfer and delete actions as icons named by their tooltips", async () => {
    renderControls({ selectedPaths: new Set([`${HOME_PATH}\\sunset.png`]) });

    for (const name of ["Copy selected files", "Move selected files", "Delete selected files"]) {
      const button = screen.getByRole("button", { name });
      expect(button).toHaveTextContent("");
      fireEvent.mouseEnter(button.parentElement!);
      expect(await screen.findByRole("tooltip")).toHaveTextContent(name);
      fireEvent.mouseLeave(button.parentElement!);
    }

    expect(screen.getByRole("button", { name: /^All/ })).toHaveTextContent("All");
    expect(screen.getByRole("button", { name: "Invert" })).toHaveTextContent("Invert");
  });

  it("toggles All to None when every visible file is selected", () => {
    const { unmount } = renderControls({ selectedPaths: new Set([`${HOME_PATH}\\sunset.png`]) });
    expect(screen.getByRole("button", { name: /^All/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Invert" })).toBeInTheDocument();
    unmount();

    renderControls();
    expect(screen.getByRole("button", { name: /^None/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Invert" })).toBeEnabled();
  });

  it("inverts the selection from the floating bar", async () => {
    const user = userEvent.setup();
    const invertSelectedPaths = vi.fn<() => void>();

    renderControls({
      invertSelectedPaths,
      selectedPaths: new Set([`${HOME_PATH}\\sunset.png`]),
    });

    await user.click(screen.getByRole("button", { name: "Invert" }));

    expect(invertSelectedPaths).toHaveBeenCalledTimes(1);
  });

  it("keeps Invert available when everything or nothing is selected", () => {
    const { unmount } = renderControls();
    expect(screen.getByRole("button", { name: /^None/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Invert" })).toBeEnabled();
    unmount();

    // Hidden selection keeps selection mode active while zero visible files are selected.
    renderControls({ selectedPaths: new Set([`${HOME_PATH}\\hidden.png`]) });
    expect(screen.getByRole("button", { name: /^All/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Invert" })).toBeEnabled();
  });

  it("disables Invert when there are no files to flip", () => {
    renderControls({ selectedPaths: new Set([`${HOME_PATH}\\hidden.png`]) }, 0);

    expect(screen.getByRole("button", { name: "Invert" })).toBeDisabled();
  });

  it("deletes only the selected files the filters leave visible", async () => {
    const user = userEvent.setup();
    const onDeleted = vi.fn<(paths: string[]) => void | Promise<void>>();
    const visiblePath = `${HOME_PATH}\\sunset.png`;
    const selectedPaths = new Set([visiblePath, `${HOME_PATH}\\beach.jpg`]);

    deleteSelectedMediaMock.mockResolvedValue({
      succeeded: [visiblePath],
      failed: [],
      responses: [],
    });

    renderControls({ selectedPaths, visiblePaths: [visiblePath], onDeleted }, 1);

    await user.click(screen.getByRole("button", { name: "Delete selected files" }));

    // The dialog promises exactly what the delete will reach, not the whole set.
    const confirmDialog = await screen.findByRole("alertdialog", { name: "Delete 1 file?" });
    await user.click(within(confirmDialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(deleteSelectedMediaMock).toHaveBeenCalledWith([visiblePath]);
      expect(onDeleted).toHaveBeenCalledWith([visiblePath]);
    });
  });

  it("deletes selected files after confirmation", async () => {
    const user = userEvent.setup();
    const onDeleted = vi.fn<(paths: string[]) => void | Promise<void>>();
    const selectedPaths = new Set([`${HOME_PATH}\\sunset.png`, `${HOME_PATH}\\beach.jpg`]);

    deleteSelectedMediaMock.mockResolvedValue({
      succeeded: Array.from(selectedPaths),
      failed: [],
      responses: [],
    });

    renderControls({ selectedPaths, onDeleted });

    await user.click(screen.getByRole("button", { name: "Delete selected files" }));

    const confirmDialog = await screen.findByRole("alertdialog", { name: "Delete 2 files?" });
    expect(confirmDialog).toHaveTextContent("Captions, findings and kept originals go with them.");
    expect(confirmDialog).toHaveTextContent("restore the files from the Trash");

    await user.click(within(confirmDialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(deleteSelectedMediaMock).toHaveBeenCalledWith(Array.from(selectedPaths));
      expect(onDeleted).toHaveBeenCalledWith(Array.from(selectedPaths));
    });
  });

  it("uses singular copy when one file is selected", async () => {
    const user = userEvent.setup();
    const selectedPaths = new Set([`${HOME_PATH}\\sunset.png`]);

    deleteSelectedMediaMock.mockResolvedValue({
      succeeded: Array.from(selectedPaths),
      failed: [],
      responses: [],
    });

    renderControls({ selectedPaths });

    await user.click(screen.getByRole("button", { name: "Delete selected files" }));

    const confirmDialog = await screen.findByRole("alertdialog", { name: "Delete 1 file?" });
    expect(within(confirmDialog).getByText("sunset.png")).toBeInTheDocument();
  });

  it("keeps controls disabled with a spinner until deletion and refresh finish", async () => {
    const user = userEvent.setup();
    let resolveDeleted: (() => void) | undefined;
    const onDeleted = vi.fn<() => Promise<void>>(
      () =>
        new Promise<void>((resolve) => {
          resolveDeleted = resolve;
        }),
    );
    const selectedPaths = new Set([`${HOME_PATH}\\sunset.png`]);

    // `onDeleted`'s pending promise holds the busy window, so this resolves at once.
    deleteSelectedMediaMock.mockResolvedValue({
      succeeded: Array.from(selectedPaths),
      failed: [],
      responses: [],
    });

    renderControls({ selectedPaths, onDeleted });

    await user.click(screen.getByRole("button", { name: "Delete selected files" }));

    const confirmDialog = await screen.findByRole("alertdialog", { name: "Delete 1 file?" });
    await user.click(within(confirmDialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(within(confirmDialog).getByRole("button", { name: "Deleting..." })).toBeDisabled();
      expect(onDeleted).toHaveBeenCalled();
    });
    expect(within(confirmDialog).getByRole("button", { name: "Deleting..." })).toHaveAttribute(
      "aria-busy",
      "true",
    );
    expect(document.querySelector(".app-icon--spin")).toBeTruthy();

    resolveDeleted!();

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
  });

  it.each([
    {
      label: "Ctrl+A from the idle state",
      selection: { selectedPaths: new Set<string>() },
      init: {},
    },
    {
      label: "Cmd+A from the idle state",
      selection: { selectedPaths: new Set<string>() },
      init: { ctrlKey: false, metaKey: true },
    },
  ])("selects every visible file on $label", ({ selection, init }) => {
    const selectAllPaths = vi.fn<() => void>();

    renderControls({ ...selection, selectAllPaths });

    const event = pressSelectAll(init);

    expect(selectAllPaths).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it("selects every visible file on Ctrl+A while already in selection mode", () => {
    const selectAllPaths = vi.fn<() => void>();

    renderControls({
      selectedPaths: new Set([`${HOME_PATH}\\sunset.png`]),
      selectAllPaths,
    });

    const event = pressSelectAll();

    expect(selectAllPaths).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
    expect(screen.getByRole("button", { name: /^All/ })).toHaveAttribute(
      "aria-keyshortcuts",
      "Control+A Meta+A",
    );
  });

  it.each([
    {
      label: "ignores Ctrl+A while scroll lock is active",
      expectedPrevented: false,
      run: (selectAllPaths: () => void) => {
        const handle = acquireScrollLock("dialog-open");
        renderControls({ selectedPaths: new Set(), selectAllPaths });
        try {
          return pressSelectAll();
        } finally {
          releaseScrollLock(handle);
        }
      },
    },
    {
      label: "leaves Ctrl+A to an editable field",
      expectedPrevented: false,
      run: (selectAllPaths: () => void) => {
        renderControls({ selectedPaths: new Set(), selectAllPaths });
        const input = document.createElement("input");
        document.body.appendChild(input);
        const event = new KeyboardEvent("keydown", {
          key: "a",
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        });
        try {
          input.dispatchEvent(event);
          return event;
        } finally {
          input.remove();
        }
      },
    },
    {
      label: "swallows Ctrl+A while a batch action is busy",
      expectedPrevented: true,
      run: (selectAllPaths: () => void) => {
        act(() => {
          useSelectionStore.setState({ selectAll: selectAllPaths });
        });
        renderWithProviders(
          <GallerySelectionControls
            visiblePaths={BOTH_PATHS}
            actions={{ busy: true } as GallerySelectionBatchActions}
          />,
        );
        return pressSelectAll();
      },
    },
  ])("$label", ({ expectedPrevented, run }) => {
    const selectAllPaths = vi.fn<() => void>();
    const event = run(selectAllPaths);

    expect(selectAllPaths).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(expectedPrevented);
  });

  it("clears the selection on Escape", () => {
    const clearSelectedPaths = vi.fn<() => void>();

    renderControls({ clearSelectedPaths });

    fireEvent.keyDown(window, { key: "Escape" });

    expect(clearSelectedPaths).toHaveBeenCalledTimes(1);
  });

  it("ignores Escape entirely while scroll lock is active", () => {
    const clearSelectedPaths = vi.fn<() => void>();
    const handle = acquireScrollLock("dialog-open");

    renderControls({ clearSelectedPaths });

    fireEvent.keyDown(window, { key: "Escape" });

    expect(clearSelectedPaths).not.toHaveBeenCalled();
    releaseScrollLock(handle);
  });

  it("ignores Escape entirely while the delete confirm dialog is open", async () => {
    const user = userEvent.setup();
    const clearSelectedPaths = vi.fn<() => void>();

    renderControls({ clearSelectedPaths });

    await user.click(screen.getByRole("button", { name: "Delete selected files" }));
    await screen.findByRole("alertdialog", { name: /^Delete \d+ files\?$/ });

    fireEvent.keyDown(window, { key: "Escape" });

    expect(clearSelectedPaths).not.toHaveBeenCalled();
  });

  it("moves selected files after choosing a destination folder", async () => {
    const user = userEvent.setup();
    const onMoved = vi.fn<(paths: string[]) => void | Promise<void>>();
    const selectedPaths = new Set([`${HOME_PATH}\\sunset.png`, `${HOME_PATH}\\beach.jpg`]);

    previewMediaTransferMock.mockResolvedValue({
      eligible: ["sunset.png", "beach.jpg"],
      conflicts: [],
      skipped: [],
    });
    transferSelectedMediaMock.mockResolvedValue({
      succeeded: Array.from(selectedPaths),
      skipped: [],
      failed: [],
      transferred: [],
    });

    renderControls({ selectedPaths, onMoved });

    await user.click(screen.getByRole("button", { name: "Move selected files" }));

    const picker = await screen.findByRole("dialog", { name: /^Move \d files?$/ });
    await pickSubfolder(user, picker, "Vacation");
    await user.click(within(picker).getByRole("button", { name: "Move here" }));

    await waitFor(() => {
      expect(previewMediaTransferMock).toHaveBeenCalledWith(
        "move",
        VACATION_PATH,
        Array.from(selectedPaths),
      );
      expect(transferSelectedMediaMock).toHaveBeenCalledWith(
        "move",
        VACATION_PATH,
        Array.from(selectedPaths),
        false,
      );
      expect(onMoved).toHaveBeenCalledWith(Array.from(selectedPaths));
    });
  });

  it("asks whether to replace files when the destination already has conflicts", async () => {
    const user = userEvent.setup();
    const selectedPaths = new Set([`${HOME_PATH}\\sunset.png`]);

    previewMediaTransferMock.mockResolvedValue({
      eligible: [],
      conflicts: ["sunset.png"],
      skipped: [],
    });
    transferSelectedMediaMock.mockResolvedValue({
      succeeded: Array.from(selectedPaths),
      skipped: [],
      failed: [],
      transferred: [],
    });

    renderControls({ selectedPaths });

    await user.click(screen.getByRole("button", { name: "Move selected files" }));

    const picker = await screen.findByRole("dialog", { name: /^Move \d files?$/ });
    await pickSubfolder(user, picker, "Vacation");
    await user.click(within(picker).getByRole("button", { name: "Move here" }));

    const overwriteDialog = await screen.findByRole("alertdialog", {
      name: "Replace existing files?",
    });
    expect(within(overwriteDialog).getByText(/move only new files/i)).toBeInTheDocument();

    await user.click(within(overwriteDialog).getByRole("button", { name: "Replace existing" }));

    await waitFor(() => {
      expect(transferSelectedMediaMock).toHaveBeenCalledWith(
        "move",
        VACATION_PATH,
        Array.from(selectedPaths),
        true,
      );
    });
  });

  it("reports files the backend could not move", async () => {
    const user = userEvent.setup();
    const onMoved = vi.fn<(paths: string[]) => void | Promise<void>>();
    const selectedPaths = new Set([`${HOME_PATH}\\sunset.png`, `${HOME_PATH}\\beach.jpg`]);

    previewMediaTransferMock.mockResolvedValue({
      eligible: ["sunset.png", "beach.jpg"],
      conflicts: [],
      skipped: [],
    });
    transferSelectedMediaMock.mockResolvedValue({
      transferred: [],
      succeeded: [`${HOME_PATH}\\beach.jpg`],
      skipped: [],
      failed: [
        { path: `${HOME_PATH}\\sunset.png`, error: "sunset.png is used by another process" },
      ],
    });

    renderControls({ selectedPaths, onMoved });

    await user.click(screen.getByRole("button", { name: "Move selected files" }));

    const picker = await screen.findByRole("dialog", { name: /^Move \d files?$/ });
    await pickSubfolder(user, picker, "Vacation");
    await user.click(within(picker).getByRole("button", { name: "Move here" }));

    expect(
      await screen.findByText(/Could not move sunset\.png: sunset\.png is used by another process/),
    ).toBeInTheDocument();
  });

  it("copies selected files and keeps them in the current folder", async () => {
    const user = userEvent.setup();
    const onMoved = vi.fn<(paths: string[]) => void | Promise<void>>();
    const onCopied = vi.fn<() => void | Promise<void>>();
    const selectedPaths = new Set([`${HOME_PATH}\\sunset.png`, `${HOME_PATH}\\beach.jpg`]);

    previewMediaTransferMock.mockResolvedValue({
      eligible: ["sunset.png", "beach.jpg"],
      conflicts: [],
      skipped: [],
    });
    transferSelectedMediaMock.mockResolvedValue({
      succeeded: Array.from(selectedPaths),
      skipped: [],
      failed: [],
      transferred: [],
    });

    renderControls({ selectedPaths, onMoved, onCopied });

    await user.click(screen.getByRole("button", { name: "Copy selected files" }));

    const picker = await screen.findByRole("dialog", { name: /^Copy \d files?$/ });
    await pickSubfolder(user, picker, "Vacation");
    await user.click(within(picker).getByRole("button", { name: "Copy here" }));

    await waitFor(() => {
      expect(previewMediaTransferMock).toHaveBeenCalledWith(
        "copy",
        VACATION_PATH,
        Array.from(selectedPaths),
      );
      expect(transferSelectedMediaMock).toHaveBeenCalledWith(
        "copy",
        VACATION_PATH,
        Array.from(selectedPaths),
        false,
      );
      expect(onCopied).toHaveBeenCalled();
    });

    // The originals stay put, so nothing is dropped and the selection survives.
    expect(onMoved).not.toHaveBeenCalled();
    expect(await screen.findByText("Copied 2 files to Vacation.")).toBeInTheDocument();
  });

  it("moves only the new files when existing ones are skipped", async () => {
    const user = userEvent.setup();
    const selectedPaths = new Set([`${HOME_PATH}\\sunset.png`]);

    previewMediaTransferMock.mockResolvedValue({
      eligible: [],
      conflicts: ["sunset.png"],
      skipped: [],
    });
    transferSelectedMediaMock.mockResolvedValue({
      succeeded: [],
      skipped: Array.from(selectedPaths),
      failed: [],
      transferred: [],
    });

    renderControls({ selectedPaths });

    await user.click(screen.getByRole("button", { name: "Move selected files" }));
    const picker = await screen.findByRole("dialog", { name: /^Move \d files?$/ });
    await pickSubfolder(user, picker, "Vacation");
    await user.click(within(picker).getByRole("button", { name: "Move here" }));

    const overwriteDialog = await screen.findByRole("alertdialog", {
      name: "Replace existing files?",
    });
    await user.click(within(overwriteDialog).getByRole("button", { name: "Skip existing" }));

    await waitFor(() => {
      expect(transferSelectedMediaMock).toHaveBeenCalledWith(
        "move",
        VACATION_PATH,
        Array.from(selectedPaths),
        false,
      );
    });
  });

  it("reports files the backend could not delete and keeps selection mode open", async () => {
    const user = userEvent.setup();
    const onDeleted = vi.fn<(paths: string[]) => void | Promise<void>>();
    const selectedPaths = new Set([`${HOME_PATH}\\sunset.png`, `${HOME_PATH}\\beach.jpg`]);

    deleteSelectedMediaMock.mockResolvedValue({
      succeeded: [`${HOME_PATH}\\sunset.png`],
      failed: [{ path: `${HOME_PATH}\\beach.jpg`, error: new Error("Permission denied") }],
      responses: [],
    });

    renderControls({ selectedPaths, onDeleted });

    await user.click(screen.getByRole("button", { name: "Delete selected files" }));

    const confirmDialog = await screen.findByRole("alertdialog", {
      name: /^Delete \d+ files\?$/,
    });
    await user.click(within(confirmDialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(onDeleted).toHaveBeenCalledWith([`${HOME_PATH}\\sunset.png`]);
    });

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(
      await screen.findByText("Could not delete beach.jpg: Permission denied"),
    ).toBeInTheDocument();
  });
  it("warns about a related file a delete left behind, and retries just that file", async () => {
    const user = userEvent.setup();
    const sunset = `${HOME_PATH}\\sunset.png`;
    const caption = `${HOME_PATH}\\sunset.txt`;
    deleteSelectedMediaMock.mockResolvedValue({
      succeeded: [sunset],
      failed: [],
      responses: [
        {
          path: sunset,
          deleted: ["sunset.png"],
          retained: [{ path: caption, message: "The file is in use" }],
          recycled: [],
        },
      ],
    });
    cleanUpAfterDeleteMock.mockResolvedValue({
      path: sunset,
      deleted: ["sunset.txt"],
      retained: [],
      recycled: [],
    });

    renderControls({ selectedPaths: new Set([sunset]) }, 1);
    await user.click(screen.getByRole("button", { name: "Delete selected files" }));
    const confirmDialog = await screen.findByRole("alertdialog", { name: "Delete 1 file?" });
    await user.click(within(confirmDialog).getByRole("button", { name: "Delete" }));

    expect(
      await screen.findByText("Deleted sunset.png, but sunset.txt could not be removed."),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(cleanUpAfterDeleteMock).toHaveBeenCalledWith(sunset, [caption]);
    expect(await screen.findByText("Removed the files left behind.")).toBeInTheDocument();
  });

  it.each(["Delete", "Backspace"] as const)("opens the delete confirm on %s", async (key) => {
    renderControls();

    const event = pressDelete(key);

    expect(
      await screen.findByRole("alertdialog", { name: /^Delete \d+ files\?$/ }),
    ).toBeInTheDocument();
    expect(event.defaultPrevented).toBe(true);
    expect(screen.getByRole("button", { name: "Delete selected files" })).toHaveAttribute(
      "aria-keyshortcuts",
      "Delete Backspace",
    );
  });

  it.each([
    {
      label: "leaves Delete alone outside selection mode",
      run: () => {
        renderControls({ selectedPaths: new Set() });
        return pressDelete();
      },
    },
    {
      label: "ignores Delete while scroll lock is active",
      run: () => {
        const handle = acquireScrollLock("dialog-open");
        renderControls();
        try {
          return pressDelete();
        } finally {
          releaseScrollLock(handle);
        }
      },
    },
    {
      label: "leaves Delete to an editable field",
      run: () => {
        renderControls();
        const input = document.createElement("input");
        document.body.appendChild(input);
        try {
          return pressDelete("Delete", {}, input);
        } finally {
          input.remove();
        }
      },
    },
    {
      label: "leaves Backspace to an editable field",
      run: () => {
        renderControls();
        const input = document.createElement("input");
        document.body.appendChild(input);
        try {
          return pressDelete("Backspace", {}, input);
        } finally {
          input.remove();
        }
      },
    },
    {
      label: "leaves Ctrl+Delete to the operating system",
      run: () => {
        renderControls();
        return pressDelete("Delete", { ctrlKey: true });
      },
    },
  ])("$label", ({ run }) => {
    const event = run();

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(event.defaultPrevented).toBe(false);
  });

  it("deletes only the filter-visible selection when armed by the Delete key", async () => {
    const user = userEvent.setup();
    const onDeleted = vi.fn<(paths: string[]) => void | Promise<void>>();
    const visiblePath = `${HOME_PATH}\\sunset.png`;
    const selectedPaths = new Set([visiblePath, `${HOME_PATH}\\beach.jpg`]);

    deleteSelectedMediaMock.mockResolvedValue({
      succeeded: [visiblePath],
      failed: [],
      responses: [],
    });

    renderControls({ selectedPaths, visiblePaths: [visiblePath], onDeleted }, 1);

    pressDelete();

    const confirmDialog = await screen.findByRole("alertdialog", { name: "Delete 1 file?" });
    await user.click(within(confirmDialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(deleteSelectedMediaMock).toHaveBeenCalledWith([visiblePath]);
      expect(onDeleted).toHaveBeenCalledWith([visiblePath]);
    });
  });
});

describe("GallerySelectionControls star", () => {
  beforeEach(() => {
    installMockBackend();
  });

  it("stars the selection, or unstars it once every selected file is starred", async () => {
    const user = userEvent.setup();
    const onStarSelection = vi.fn<() => void>();
    const { unmount } = renderControls({ onStarSelection, selectionStarred: false });

    await user.click(screen.getByRole("button", { name: "Star selected files" }));
    expect(onStarSelection).toHaveBeenCalledOnce();
    unmount();

    renderControls({ onStarSelection, selectionStarred: true });
    expect(screen.getByRole("button", { name: "Unstar selected files" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("leaves the star out where nothing can star the selection", () => {
    renderControls();

    expect(screen.queryByRole("button", { name: /star selected files/i })).toBeNull();
  });
});
