import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  RestoreCaptionsDialog,
  type RestoreCaptionsDialogProps,
} from "@/features/operations/restore/RestoreCaptionsDialog";
import { HOME_PATH, homeFolder, mediaItem } from "@/test/fixtures";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithQueryClient } from "@/test/queryClient";

const FOLDER = HOME_PATH;

const SUNSET = mediaItem("sunset.png", FOLDER, {
  file: { width: 1920, height: 1080, modified_at: "2026-01-01T10:00:00Z" },
  caption: {
    has_description: true,
    has_caption_file: true,
    description: "Golden hour over the calm lake",
    revision: "rev-sunset",
  },
});

const BEACH = mediaItem("beach.jpg", FOLDER, {
  file: { width: 2400, height: 1600, modified_at: "2026-01-02T10:00:00Z" },
  caption: {
    has_description: false,
    has_caption_file: false,
    description: null,
    status: "none",
    revision: null,
  },
});

const BROKEN = mediaItem("broken.png", FOLDER, {
  file: { width: 1280, height: 720, modified_at: "2026-01-03T10:00:00Z" },
  caption: {
    has_description: false,
    has_caption_file: true,
    description: null,
    status: "unreadable",
    read_error: "encoding",
    revision: "rev-broken",
  },
});

const CORRUPT_BACKUP = mediaItem("corrupt.png", FOLDER, {
  file: { width: 1280, height: 720, modified_at: "2026-01-04T10:00:00Z" },
  caption: {
    has_description: true,
    has_caption_file: true,
    description: "Readable current caption",
    revision: "rev-corrupt",
  },
});

const FOLDER_DATA = {
  ...homeFolder,
  items: [SUNSET, BEACH, BROKEN, CORRUPT_BACKUP],
};

function renderCompareDialog(overrides: Partial<RestoreCaptionsDialogProps> = {}) {
  const onStartRestore = vi
    .fn<RestoreCaptionsDialogProps["onStartRestore"]>()
    .mockResolvedValue(true);
  const onClose = vi.fn<() => void>();
  const view = renderWithQueryClient(
    <RestoreCaptionsDialog
      folderPath={FOLDER}
      folderLabel="Photos"
      scopeLabel="Whole folder"
      paths={undefined}
      onStartRestore={onStartRestore}
      onClose={onClose}
      {...overrides}
    />,
  );
  return { ...view, onStartRestore, onClose };
}

describe("RestoreCaptionsDialog", () => {
  it("loads manifest once, fetches diff only for the active file, and navigates by click and keys", async () => {
    const user = userEvent.setup();
    const { requestsTo } = installMockBackend({
      folderByPath: { undefined: FOLDER_DATA, [FOLDER]: FOLDER_DATA },
      captionBackups: {
        [SUNSET.file.path]: "Warm sunset over the misty fjord",
        [BEACH.file.path]: "Sandy shoreline under bright clouds",
      },
    });

    renderCompareDialog();
    const dialog = screen.getByRole("dialog", { name: "Compare caption backup" });

    // First item is selected automatically and only its diff is fetched.
    expect(
      await within(dialog).findByRole("heading", { level: 3, name: "sunset.png" }),
    ).toBeInTheDocument();
    expect(await within(dialog).findByText(/misty/)).toBeInTheDocument();
    const sunsetDiffUrl = `/api/caption/backup/diff?path=${encodeURIComponent(SUNSET.file.path)}`;
    const beachDiffUrl = `/api/caption/backup/diff?path=${encodeURIComponent(BEACH.file.path)}`;
    const sunsetInitialCalls = requestsTo(sunsetDiffUrl, "GET").length;
    expect(sunsetInitialCalls).toBeGreaterThanOrEqual(1);
    expect(requestsTo(beachDiffUrl, "GET")).toHaveLength(0);

    // ArrowDown steps to the second item and loads its diff on demand.
    await user.keyboard("{ArrowDown}");
    expect(
      await within(dialog).findByRole("heading", { level: 3, name: "beach.jpg" }),
    ).toBeInTheDocument();
    expect(
      await within(dialog).findByText("Sandy shoreline under bright clouds"),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("No caption")).toBeInTheDocument();
    expect(requestsTo(beachDiffUrl, "GET")).toHaveLength(1);

    // Clicking Previous steps back to sunset.png using the in-session cache (no extra fetch).
    await user.click(within(dialog).getByRole("button", { name: "Previous caption" }));
    expect(
      await within(dialog).findByRole("heading", { level: 3, name: "sunset.png" }),
    ).toBeInTheDocument();
    expect(requestsTo(sunsetDiffUrl, "GET")).toHaveLength(sunsetInitialCalls);
  });

  it("filters by status chips and server search, and recovers from an empty search", async () => {
    const user = userEvent.setup();
    const { requestsTo } = installMockBackend({
      folderByPath: { undefined: FOLDER_DATA, [FOLDER]: FOLDER_DATA },
      captionBackups: {
        [SUNSET.file.path]: "Warm sunset over the misty fjord",
        [BEACH.file.path]: "Sandy shoreline under bright clouds",
      },
    });

    renderCompareDialog();
    const dialog = screen.getByRole("dialog", { name: "Compare caption backup" });
    await within(dialog).findByRole("heading", { level: 3, name: "sunset.png" });

    // Kind chip filters client-side immediately to New captions.
    await user.click(within(dialog).getByRole("radio", { name: /^New/ }));
    expect(
      await within(dialog).findByRole("heading", { level: 3, name: "beach.jpg" }),
    ).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: /sunset\.png/ })).toBeNull();

    // Switch back to All and search by backup caption text.
    await user.click(within(dialog).getByRole("radio", { name: /^All/ }));
    const search = within(dialog).getByRole("searchbox", { name: "Filter by file or caption" });
    await user.type(search, "fjord");

    await waitFor(() => {
      expect(within(dialog).queryByRole("button", { name: /beach\.jpg/ })).toBeNull();
    });
    expect(
      within(dialog).getByRole("heading", { level: 3, name: "sunset.png" }),
    ).toBeInTheDocument();
    expect(
      requestsTo(`/api/caption/backup/compare?path=${encodeURIComponent(FOLDER)}`, "POST").length,
    ).toBeGreaterThanOrEqual(2);

    // Search with no matches offers Clear filters.
    await user.clear(search);
    await user.type(search, "zzz-no-match");
    expect(await within(dialog).findByText("No matching captions")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Clear filters" }));
    expect(
      await within(dialog).findByRole("heading", { level: 3, name: "sunset.png" }),
    ).toBeInTheDocument();
  });

  it("switches between Split and Inline layouts and toggles Full JSON for JSON captions", async () => {
    const user = userEvent.setup();
    const currentJson = JSON.stringify({
      high_level_description: "A quiet mountain lake at dawn.",
      style_description: { lighting: "soft" },
    });
    const backupJson = JSON.stringify({
      high_level_description: "A quiet mountain lake at dawn.",
      style_description: { lighting: "harsh" },
    });
    const jsonItem = mediaItem("scene.png", FOLDER, {
      caption: {
        has_description: true,
        has_caption_file: true,
        description: currentJson,
        extension: ".json",
        revision: "rev-json",
      },
    });
    const jsonFolder = { ...homeFolder, items: [jsonItem] };
    installMockBackend({
      folderByPath: { undefined: jsonFolder, [FOLDER]: jsonFolder },
      captionBackups: { [jsonItem.file.path]: backupJson },
      captionBackupMeta: { [jsonItem.file.path]: { extension: ".json" } },
    });

    renderCompareDialog();
    const dialog = screen.getByRole("dialog", { name: "Compare caption backup" });
    await within(dialog).findByRole("heading", { level: 3, name: "scene.png" });

    // Defaults to Split layout with Current caption / Backup headers and collapsed unchanged JSON.
    expect(within(dialog).getByRole("radio", { name: "Split" })).toBeChecked();
    expect(await within(dialog).findByText("Current caption")).toBeInTheDocument();
    expect(within(dialog).getByText("Backup")).toBeInTheDocument();
    expect(within(dialog).queryByText(/quiet mountain lake/)).toBeNull();

    // Toggling Full JSON reveals unchanged lines too.
    await user.click(within(dialog).getByRole("switch", { name: "Full JSON" }));
    expect(within(dialog).getAllByText(/quiet mountain lake/).length).toBeGreaterThanOrEqual(1);

    // Switching to Inline persists layout preference.
    await user.click(within(dialog).getByRole("radio", { name: "Inline" }));
    expect(localStorage.getItem("restore-captions-diff-layout")).toBe("inline");
  });

  it("supports checkboxes, Select all, Clear, selective restore, and bulk restore", async () => {
    const user = userEvent.setup();
    installMockBackend({
      folderByPath: { undefined: FOLDER_DATA, [FOLDER]: FOLDER_DATA },
      captionBackups: {
        [SUNSET.file.path]: "Warm sunset over the misty fjord",
        [BEACH.file.path]: "Sandy shoreline under bright clouds",
      },
    });

    const { onStartRestore } = renderCompareDialog();
    const dialog = screen.getByRole("dialog", { name: "Compare caption backup" });
    await within(dialog).findByRole("heading", { level: 3, name: "sunset.png" });

    // Unselected state offers Restore all 2.
    expect(within(dialog).getByRole("button", { name: "Restore all 2" })).toBeEnabled();

    // Selecting one row switches footer action to Restore 1 selected.
    await user.click(within(dialog).getByRole("checkbox", { name: "Select beach.jpg" }));
    const restoreSelected = within(dialog).getByRole("button", { name: "Restore 1 selected" });
    await user.click(restoreSelected);
    await waitFor(() => {
      expect(onStartRestore).toHaveBeenCalledExactlyOnceWith([BEACH.file.path]);
    });

    // Clear resets back to Restore all 2, and Select all checks every visible restorable row.
    await user.click(within(dialog).getByRole("button", { name: "Clear" }));
    expect(within(dialog).getByRole("button", { name: "Restore all 2" })).toBeEnabled();

    await user.click(within(dialog).getByRole("checkbox", { name: "Select all (2)" }));
    expect(within(dialog).getByRole("button", { name: "Restore 2 selected" })).toBeEnabled();
    await user.click(within(dialog).getByRole("button", { name: "Clear" }));

    onStartRestore.mockClear();
    await user.click(within(dialog).getByRole("button", { name: "Restore all 2" }));
    await waitFor(() => {
      expect(onStartRestore).toHaveBeenCalledExactlyOnceWith(undefined);
    });
  });

  it("handles unreadable current vs unreadable backup and single-file conflict reload", async () => {
    const user = userEvent.setup();
    const { requestsTo } = installMockBackend({
      folderByPath: { undefined: FOLDER_DATA, [FOLDER]: FOLDER_DATA },
      captionBackups: {
        [BROKEN.file.path]: "Clean recovered caption",
        [CORRUPT_BACKUP.file.path]: "ignored",
      },
      captionBackupMeta: {
        [BROKEN.file.path]: { currentUnreadable: true },
        [CORRUPT_BACKUP.file.path]: { backupUnreadable: true },
      },
    });

    renderCompareDialog();
    const dialog = screen.getByRole("dialog", { name: "Compare caption backup" });

    // Unreadable current caption still previews the backup and enables Restore.
    expect(
      await within(dialog).findByText("Could not read the current caption"),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("Clean recovered caption")).toBeInTheDocument();
    const restoreBtn = within(dialog).getByRole("button", { name: "Restore this caption" });
    expect(restoreBtn).toBeEnabled();

    // Unreadable backup shows error and disables both checkbox and Restore.
    await user.click(within(dialog).getByRole("button", { name: /corrupt\.png/ }));
    expect(
      await within(dialog).findByText("Could not read the backed up caption"),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Restore this caption" })).toBeDisabled();
    expect(within(dialog).getByRole("checkbox", { name: "Select corrupt.png" })).toBeDisabled();

    // Restoring broken.png succeeds in place without re-fetching /compare.
    await user.click(within(dialog).getByRole("button", { name: /broken\.png/ }));
    const compareCallsBefore = requestsTo(
      `/api/caption/backup/compare?path=${encodeURIComponent(FOLDER)}`,
      "POST",
    ).length;
    await user.click(within(dialog).getByRole("button", { name: "Restore this caption" }));
    expect(await within(dialog).findByText("Restored from backup")).toBeInTheDocument();
    expect(
      requestsTo(`/api/caption/backup/compare?path=${encodeURIComponent(FOLDER)}`, "POST"),
    ).toHaveLength(compareCallsBefore);
  });

  it("surfaces a 409 conflict on single-file restore and reloads the diff on Reload diff", async () => {
    const user = userEvent.setup();
    let conflict = true;
    let diffFetches = 0;
    const { fetchMock } = installMockBackend({
      folderByPath: { undefined: FOLDER_DATA, [FOLDER]: FOLDER_DATA },
      captionBackups: { [SUNSET.file.path]: "Warm sunset over the misty fjord" },
    });
    const baseFetch = fetchMock.getMockImplementation();
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input, init) => {
        const rawUrl =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        const pathname = new URL(rawUrl, "http://localhost").pathname;
        if (pathname === "/api/caption/backup/diff") diffFetches += 1;
        if (conflict && pathname === "/api/caption/backup/restore") {
          return new Response(
            JSON.stringify({
              detail: "The caption of sunset.png changed since it was loaded",
              code: "caption_conflict",
            }),
            { status: 409, headers: { "Content-Type": "application/json" } },
          );
        }
        return baseFetch ? baseFetch(input, init) : new Response("Not found", { status: 404 });
      }),
    );

    renderCompareDialog();
    const dialog = screen.getByRole("dialog", { name: "Compare caption backup" });
    await within(dialog).findByRole("heading", { level: 3, name: "sunset.png" });
    const restoreBtn = within(dialog).getByRole("button", { name: "Restore this caption" });
    await waitFor(() => expect(restoreBtn).toBeEnabled());

    await user.click(restoreBtn);
    expect(await within(dialog).findByText("Could not restore this caption")).toBeInTheDocument();
    expect(
      within(dialog).getByText("The caption of sunset.png changed since it was loaded"),
    ).toBeInTheDocument();

    conflict = false;
    const fetchesBeforeReload = diffFetches;
    await user.click(within(dialog).getByRole("button", { name: "Reload diff" }));
    await waitFor(() => expect(diffFetches).toBe(fetchesBeforeReload + 1));
    expect(within(dialog).queryByText("Could not restore this caption")).toBeNull();
  });

  it("shows an error state with Try again when compare fails", async () => {
    const user = userEvent.setup();
    let fail = true;
    const { fetchMock } = installMockBackend({
      folderByPath: { undefined: FOLDER_DATA, [FOLDER]: FOLDER_DATA },
      captionBackups: { [SUNSET.file.path]: "Warm sunset" },
    });
    const baseFetch = fetchMock.getMockImplementation();
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input, init) => {
        const rawUrl =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (
          fail &&
          new URL(rawUrl, "http://localhost").pathname === "/api/caption/backup/compare"
        ) {
          return new Response(JSON.stringify({ detail: "Backup folder unreadable" }), {
            status: 500,
            headers: { "Content-Type": "application/json" },
          });
        }
        return baseFetch ? baseFetch(input, init) : new Response("Not found", { status: 404 });
      }),
    );

    renderCompareDialog();
    const dialog = screen.getByRole("dialog", { name: "Compare caption backup" });
    expect(
      await within(dialog).findByText("Could not load backup differences"),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("Backup folder unreadable")).toBeInTheDocument();

    fail = false;
    await user.click(within(dialog).getByRole("button", { name: "Try again" }));
    expect(
      await within(dialog).findByRole("heading", { level: 3, name: "sunset.png" }),
    ).toBeInTheDocument();
  });
});
