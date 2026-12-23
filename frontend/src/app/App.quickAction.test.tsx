import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import * as foldersApi from "@/features/folder/api/folders";
import { HOME_PATH, homeFolder, VACATION_PATH } from "@/test/fixtures";
import { installMockBackend } from "@/test/mockBackend";
import { renderApp } from "@/test/renderApp";

async function openQuickAction(user: ReturnType<typeof userEvent.setup>) {
  await user.keyboard("{Control>}p{/Control}");
}

async function selectHomeAction(user: ReturnType<typeof userEvent.setup>, palette: HTMLElement) {
  const action = within(palette).getByRole("option", { name: /^Home\b/ });
  const index = within(palette).getAllByRole("option").indexOf(action);
  await user.keyboard("{ArrowDown}".repeat(index) + "{Enter}");
}

async function waitForHomeFolder() {
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "View sunset.png" })).toBeInTheDocument();
  });
}

afterEach(() => {
  localStorage.clear();
});

describe("App: quick action bar", () => {
  it("navigates Home from a subfolder and retains the action in recent history", async () => {
    const user = userEvent.setup();
    installMockBackend();
    window.history.replaceState(null, "", `/?path=${encodeURIComponent(VACATION_PATH)}`);
    renderApp();
    await screen.findByRole("button", { name: "View lake.png" });
    const roots = vi.spyOn(foldersApi, "fetchFolderRoots");

    await openQuickAction(user);
    const palette = await screen.findByRole("dialog", { name: "Quick actions" });
    await user.type(within(palette).getByRole("combobox"), "home");
    await selectHomeAction(user, palette);

    await waitForHomeFolder();
    expect(roots).not.toHaveBeenCalled();
    expect(new URLSearchParams(window.location.search).get("path")).toBe(HOME_PATH);
    expect(screen.queryByRole("dialog", { name: "Quick actions" })).not.toBeInTheDocument();

    await openQuickAction(user);
    // At home the action has nothing to do, so neither list offers it.
    await screen.findByRole("group", { name: "Run a job" });
    expect(screen.queryByRole("group", { name: "Recent" })).not.toBeInTheDocument();
    await user.type(screen.getByRole("combobox"), "home");
    const homeAction = screen.getByRole("option", { name: /^Home\b/ });
    expect(homeAction).toHaveAttribute("aria-disabled", "true");
    const historyLength = window.history.length;
    await user.click(homeAction);
    expect(screen.getByRole("dialog", { name: "Quick actions" })).toBeInTheDocument();
    expect(roots).not.toHaveBeenCalled();
    expect(window.history.length).toBe(historyLength);
  });

  it.each([undefined, "C:\\Missing"])(
    "resolves Home through the roots API after initial folder failure at %s",
    async (path) => {
      const user = userEvent.setup();
      const options = { failFolder: true };
      installMockBackend(options);
      if (path) {
        window.history.replaceState(null, "", `/?path=${encodeURIComponent(path)}`);
      }
      renderApp();
      await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
      if (path) await screen.findByText("Folder not found");

      const roots = vi.spyOn(foldersApi, "fetchFolderRoots");
      await openQuickAction(user);
      const palette = await screen.findByRole("dialog", { name: "Quick actions" });
      await user.type(within(palette).getByRole("combobox"), "home");
      options.failFolder = false;
      await selectHomeAction(user, palette);

      await waitForHomeFolder();
      // The path bar's drive query, mounted once Home shows, reads roots too, always with a signal.
      expect(roots.mock.calls.filter(([signal]) => signal === undefined)).toHaveLength(1);
      expect(new URLSearchParams(window.location.search).get("path")).toBe(HOME_PATH);
    },
  );

  it("reports a roots failure without navigating away from a failed folder", async () => {
    const user = userEvent.setup();
    installMockBackend();
    const missingPath = "C:\\Missing";
    window.history.replaceState(null, "", `/?path=${encodeURIComponent(missingPath)}`);
    renderApp();
    await screen.findByText("Folder not found");
    expect(screen.getByRole("button", { name: /^Run job/ })).toBeDisabled();
    vi.spyOn(foldersApi, "fetchFolderRoots").mockRejectedValue(new Error("Home unavailable"));
    const historyLength = window.history.length;

    await openQuickAction(user);
    const palette = await screen.findByRole("dialog", { name: "Quick actions" });
    await user.type(within(palette).getByRole("combobox"), "home");
    await selectHomeAction(user, palette);

    expect(await screen.findByText("Home unavailable")).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Quick actions" })).not.toBeInTheDocument();
    expect(window.history.length).toBe(historyLength);
    expect(new URLSearchParams(window.location.search).get("path")).toBe(missingPath);
  });

  it("keeps Home searchable but disabled at home using equivalent folder paths", async () => {
    const user = userEvent.setup();
    installMockBackend({
      folderByPath: { undefined: { ...homeFolder, home: "c:/photos/" } },
    });
    renderApp();
    await waitForHomeFolder();
    const roots = vi.spyOn(foldersApi, "fetchFolderRoots");
    await openQuickAction(user);
    const palette = await screen.findByRole("dialog", { name: "Quick actions" });
    await user.type(within(palette).getByRole("combobox"), "go to your home folder");
    const action = within(palette).getByRole("option", { name: /^Home\b/ });

    expect(action).toHaveAttribute("aria-disabled", "true");
    await user.click(action);
    expect(roots).not.toHaveBeenCalled();
    expect(palette).toBeInTheDocument();
  });

  it("opens on Ctrl+P and navigates into a subfolder on Enter", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();
    await waitForHomeFolder();

    await openQuickAction(user);

    const palette = await screen.findByRole("dialog", { name: "Quick actions" });
    await user.type(within(palette).getByRole("combobox"), "vacation");

    await within(palette).findByRole("option", { name: /^Vacation/ });

    await user.keyboard("{Enter}");

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "View lake.png" })).toBeInTheDocument();
    });
    expect(screen.queryByRole("dialog", { name: "Quick actions" })).not.toBeInTheDocument();
  });

  it("opens a job's dialog, the same one the automation menu opens", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();
    await waitForHomeFolder();

    await openQuickAction(user);

    const palette = await screen.findByRole("dialog", { name: "Quick actions" });
    await user.type(within(palette).getByRole("combobox"), "set captions");
    await user.keyboard("{Enter}");

    await screen.findByRole("dialog", { name: "Set captions" });
    expect(screen.queryByRole("dialog", { name: "Quick actions" })).not.toBeInTheDocument();
  });

  it("opens Strip metadata in the focused job sheet with a destructive action", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();
    await waitForHomeFolder();

    await openQuickAction(user);

    const palette = await screen.findByRole("dialog", { name: "Quick actions" });
    await user.type(within(palette).getByRole("combobox"), "strip metadata");
    await user.keyboard("{Enter}");

    const dialog = await screen.findByRole("dialog", { name: "Strip metadata" });
    expect(within(dialog).getByRole("button", { name: "Run on 3 files" })).toHaveClass(
      "button--danger-solid",
    );
  });

  it.each([
    {
      query: "copy selected",
      optionName: /^Copy selected files/,
      dialogRole: "dialog" as const,
      dialogName: "Copy 1 file",
    },
    {
      query: "move selected",
      optionName: /^Move selected files/,
      dialogRole: "dialog" as const,
      dialogName: "Move 1 file",
    },
    {
      query: "delete selected",
      optionName: /^Delete selected files/,
      dialogRole: "alertdialog" as const,
      dialogName: "Delete 1 file?",
    },
  ])(
    "routes $query from the palette to $dialogName",
    async ({ query, optionName, dialogRole, dialogName }) => {
      const user = userEvent.setup();
      installMockBackend();
      renderApp();
      await waitForHomeFolder();

      await user.click(screen.getByRole("checkbox", { name: "Select sunset.png" }));
      await openQuickAction(user);
      const palette = await screen.findByRole("dialog", { name: "Quick actions" });
      await user.type(within(palette).getByRole("combobox"), query);
      await user.click(within(palette).getByRole("option", { name: optionName }));

      expect(await screen.findByRole(dialogRole, { name: dialogName })).toBeInTheDocument();
      expect(screen.queryByRole("dialog", { name: "Quick actions" })).not.toBeInTheDocument();
    },
  );

  it.each(["Accept", "Delete"])(
    "asks before the palette's %s all staged candidates",
    async (verb) => {
      const user = userEvent.setup();
      const pendingHome = {
        ...homeFolder,
        items: homeFolder.items.map((item) =>
          item.name === "sunset.png" ? { ...item, has_candidate: true } : item,
        ),
      };
      installMockBackend({ folderByPath: { undefined: pendingHome, [HOME_PATH]: pendingHome } });
      renderApp();
      await waitForHomeFolder();

      await openQuickAction(user);
      const palette = await screen.findByRole("dialog", { name: "Quick actions" });
      await user.type(within(palette).getByRole("combobox"), "staged candidates");
      await user.click(
        within(palette).getByRole("option", { name: new RegExp(`^${verb} all staged candidates`) }),
      );

      expect(
        await screen.findByRole("alertdialog", { name: `${verb} all staged candidates?` }),
      ).toBeInTheDocument();
    },
  );

  it("selects every visible file and enters selection mode", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();
    await waitForHomeFolder();

    await openQuickAction(user);
    const palette = await screen.findByRole("dialog", { name: "Quick actions" });
    await user.type(within(palette).getByRole("combobox"), "select all");
    await user.keyboard("{Enter}");

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Quick actions" })).not.toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "Clear selection" })).toBeInTheDocument();
    expect(screen.getByRole("toolbar", { name: "Selection" })).toHaveTextContent("3selected");
  });

  it("offers the reset only once a filter is on, then restores every file", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();
    await waitForHomeFolder();

    // Nothing filtered yet, so the reset is present but inert.
    await openQuickAction(user);
    let palette = await screen.findByRole("dialog", { name: "Quick actions" });
    await user.type(within(palette).getByRole("combobox"), "reset");
    expect(within(palette).getByRole("option", { name: /Reset all filters/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await user.keyboard("{Escape}");

    await openQuickAction(user);
    palette = await screen.findByRole("dialog", { name: "Quick actions" });
    await user.type(within(palette).getByRole("combobox"), "missing");
    await user.click(within(palette).getByRole("option", { name: /Missing caption/ }));

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "View sunset.png" })).not.toBeInTheDocument();
    });

    await openQuickAction(user);
    palette = await screen.findByRole("dialog", { name: "Quick actions" });
    await user.type(within(palette).getByRole("combobox"), "reset");
    await user.click(within(palette).getByRole("option", { name: /Reset all filters/ }));

    await waitForHomeFolder();
    expect(screen.getByRole("button", { name: "View beach.jpg" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "View waves.mp4" })).toBeInTheDocument();
  });
});

describe("App: quick action view and settings rows", () => {
  async function runFromPalette(user: ReturnType<typeof userEvent.setup>, query: string) {
    await openQuickAction(user);
    const palette = await screen.findByRole("dialog", { name: "Quick actions" });
    await user.type(within(palette).getByRole("combobox"), query);
    await user.keyboard("{Enter}");
  }

  async function paletteRow(user: ReturnType<typeof userEvent.setup>, query: string, name: RegExp) {
    await openQuickAction(user);
    const palette = await screen.findByRole("dialog", { name: "Quick actions" });
    await user.type(within(palette).getByRole("combobox"), query);
    return within(palette).getByRole("option", { name });
  }

  it("switches the display mode and the sort", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();
    await waitForHomeFolder();

    await runFromPalette(user, "view: list");
    expect(await paletteRow(user, "view: list", /^View: List/)).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await user.keyboard("{Escape}");

    await runFromPalette(user, "sort by file size (largest)");
    expect(
      await paletteRow(user, "file size (largest)", /^Sort by File size \(largest\)/),
    ).toHaveAttribute("aria-disabled", "true");
  });

  it("opens Settings on the page that was picked", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();
    await waitForHomeFolder();

    await runFromPalette(user, "settings: sampling");

    await screen.findByRole("dialog", { name: "Settings" });
    expect(screen.getByRole("tab", { name: /^Vision model/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(await screen.findByRole("tab", { name: "Sampling" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("hides the folder sidebar and shows it again", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();
    await waitForHomeFolder();

    await runFromPalette(user, "toggle folder sidebar");
    expect(await screen.findByRole("button", { name: "Show sidebar" })).toBeInTheDocument();

    await runFromPalette(user, "toggle folder sidebar");
    expect(await screen.findByRole("button", { name: "Hide sidebar" })).toBeInTheDocument();
  });

  it("opens the Activity panel on Jobs", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();
    await waitForHomeFolder();

    await runFromPalette(user, "open jobs");

    expect(await screen.findByRole("complementary", { name: "Activity" })).toBeInTheDocument();
  });

  it("hands a query nothing matches to the gallery search", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();
    await waitForHomeFolder();

    await runFromPalette(user, "qwxz");

    expect(
      screen.getByRole("searchbox", { name: "Search files and folders by name or caption" }),
    ).toHaveValue("qwxz");
  });
});
