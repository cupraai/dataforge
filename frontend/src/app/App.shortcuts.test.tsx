import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { stubDialogClock } from "@/test/dialogClock";
import { HOME_PATH, VACATION_PATH, homeFolder } from "@/test/fixtures";
import { installMockBackend } from "@/test/mockBackend";
import { renderApp } from "@/test/renderApp";

async function renderAt(path?: string) {
  const user = userEvent.setup();
  installMockBackend();
  if (path) window.history.replaceState(null, "", `/?path=${encodeURIComponent(path)}`);
  renderApp();
  await screen.findByRole("button", {
    name: path === VACATION_PATH ? "View lake.png" : "View sunset.png",
  });
  return user;
}

function currentPath() {
  return new URLSearchParams(window.location.search).get("path");
}

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("App: keyboard shortcuts", () => {
  it("goes to the parent folder with Alt+Up", async () => {
    const user = await renderAt(VACATION_PATH);

    await user.keyboard("{Alt>}{ArrowUp}{/Alt}");

    await screen.findByRole("button", { name: "View sunset.png" });
    expect(currentPath()).toBe(HOME_PATH);
  });

  it("goes to the home folder with Alt+Home", async () => {
    const user = await renderAt(VACATION_PATH);

    await user.keyboard("{Alt>}{Home}{/Alt}");

    await screen.findByRole("button", { name: "View sunset.png" });
    expect(currentPath()).toBe(HOME_PATH);
  });

  it("starts a new folder with Alt+N", async () => {
    const user = await renderAt();

    await user.keyboard("{Alt>}n{/Alt}");

    const dialog = await screen.findByRole("dialog", { name: "New folder" });
    expect(within(dialog).getByRole("textbox")).toHaveValue("");
  });

  it("hides and shows hidden folders with Alt+H, from the palette row", async () => {
    const user = userEvent.setup();
    const cache = {
      name: ".cache",
      path: `${HOME_PATH}\\.cache`,
      hidden: true,
      file_count: 0,
      captioned_count: 0,
      issue_count: 0,
      cover: [],
    };
    installMockBackend({
      folderByPath: {
        [HOME_PATH]: { ...homeFolder, subfolders: [cache, ...homeFolder.subfolders] },
      },
    });
    window.history.replaceState(null, "", `/?path=${encodeURIComponent(HOME_PATH)}`);
    renderApp();
    await screen.findByRole("button", { name: /\.cache/ });

    await user.keyboard("{Alt>}h{/Alt}");

    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /\.cache/ })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("button", { name: /Vacation/ })).toBeInTheDocument();

    await user.keyboard("{Alt>}h{/Alt}");

    await screen.findByRole("button", { name: /\.cache/ });
  });

  it("leaves Alt+N to a text field", async () => {
    const user = await renderAt();

    await user.keyboard("{Control>}f{/Control}");
    await user.keyboard("{Alt>}n{/Alt}");

    expect(screen.queryByRole("dialog", { name: "New folder" })).not.toBeInTheDocument();
  });

  it("does not navigate from behind an open dialog", async () => {
    const user = await renderAt(VACATION_PATH);

    await user.keyboard("?");
    await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
    await user.keyboard("{Alt>}{ArrowUp}{/Alt}");

    expect(currentPath()).toBe(VACATION_PATH);
  });

  it("lists every shortcut outside the video editor on ?", async () => {
    const user = await renderAt();

    await user.keyboard("?");

    const dialog = await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
    const global = within(dialog).getByRole("region", { name: "Anywhere" });
    expect(within(global).getByText("Quick actions")).toBeInTheDocument();
    expect(within(global).getByText("Ctrl+P")).toBeInTheDocument();
    expect(within(dialog).getByRole("region", { name: "Review" })).toBeInTheDocument();
    expect(within(dialog).queryByRole("region", { name: "Video editor" })).not.toBeInTheDocument();

    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Keyboard shortcuts" })).not.toBeInTheDocument(),
    );
  });

  it("gives the shortcut list one Close button, and Enter after opening leaves it open", async () => {
    const { passOpenGrace } = stubDialogClock();
    const user = await renderAt();

    await user.keyboard("?");
    const dialog = await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
    expect(within(dialog).getAllByRole("button", { name: "Close" })).toHaveLength(1);
    passOpenGrace();
    await user.keyboard("{Enter}");

    expect(dialog).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Keyboard shortcuts" })).toBe(dialog);
  });

  it("opens the shortcut list from the palette, which shows each row's keys", async () => {
    const user = await renderAt();

    await user.keyboard("{Control>}p{/Control}");
    const palette = await screen.findByRole("dialog", { name: "Quick actions" });
    await user.type(within(palette).getByRole("combobox"), "keyboard");

    const row = within(palette).getByRole("option", { name: /^Keyboard shortcuts/ });
    expect(row).toHaveAttribute("aria-keyshortcuts", "?");
    await user.keyboard("{Enter}");

    expect(await screen.findByRole("dialog", { name: "Keyboard shortcuts" })).toBeInTheDocument();
  });

  it("opens Settings with Ctrl+, from search while leaving Ctrl+Z to the input", async () => {
    const user = await renderAt();

    await user.keyboard("{Control>}f{/Control}");
    await user.type(screen.getByRole("searchbox"), "sunset");
    await user.keyboard("{Control>}z{/Control}");
    expect(screen.queryByRole("dialog", { name: "Settings" })).not.toBeInTheDocument();

    await user.keyboard("{Control>},{/Control}");
    expect(await screen.findByRole("dialog", { name: "Settings" })).toBeInTheDocument();
  });
});
