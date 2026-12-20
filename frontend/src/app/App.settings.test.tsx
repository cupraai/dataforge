import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { HOME_PATH, VACATION_PATH } from "@/test/fixtures";
import { installMockBackend } from "@/test/mockBackend";
import { renderApp } from "@/test/renderApp";

async function renderHome() {
  const user = userEvent.setup();
  renderApp();
  await screen.findByRole("button", { name: "View sunset.png" });
  return user;
}

async function runQuickAction(user: ReturnType<typeof userEvent.setup>, query: string) {
  await user.keyboard("{Control>}p{/Control}");
  const palette = await screen.findByRole("dialog", { name: "Quick actions" });
  await user.type(within(palette).getByRole("combobox"), query);
  await user.keyboard("{Enter}");
}

beforeEach(() => {
  installMockBackend();
});

afterEach(() => {
  localStorage.clear();
});

describe("App: settings", () => {
  it("opens from the toolbar and closes without saving", async () => {
    const user = await renderHome();

    await user.click(screen.getByRole("button", { name: "Open settings" }));
    const dialog = await screen.findByRole("dialog", { name: "Settings" });
    expect(within(dialog).getByRole("radiogroup", { name: "Color scheme" })).toBeVisible();

    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "Settings" })).not.toBeInTheDocument();
  });

  it("opens with Ctrl+comma", async () => {
    const user = await renderHome();

    await user.keyboard("{Control>},{/Control}");

    expect(await screen.findByRole("dialog", { name: "Settings" })).toBeInTheDocument();
  });

  it("opens from the quick action bar", async () => {
    const user = await renderHome();

    await runQuickAction(user, "preferences");

    expect(await screen.findByRole("dialog", { name: "Settings" })).toBeInTheDocument();
  });

  it("closes on a discarded browser Back and drops the unsaved preview", async () => {
    const user = await renderHome();
    const folder = () => new URLSearchParams(window.location.search).get("path");
    const [vacation] = screen.getAllByRole("button", { name: "Vacation" });
    await user.click(vacation);
    await waitFor(() => expect(folder()).toBe(VACATION_PATH));
    const theme = document.documentElement.dataset.theme;

    await user.click(screen.getByRole("button", { name: "Open settings" }));
    const dialog = await screen.findByRole("dialog", { name: "Settings" });
    await user.click(within(dialog).getByRole("radio", { name: /^Light/ }));
    expect(document.documentElement.dataset.theme).toBe("light");
    act(() => window.history.back());
    const prompt = await screen.findByRole("alertdialog", { name: "Discard changes?" });
    await user.click(within(prompt).getByRole("button", { name: "Discard" }));

    await waitFor(() => expect(folder()).toBe(HOME_PATH));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Settings" })).not.toBeInTheDocument(),
    );
    expect(document.documentElement.dataset.theme).toBe(theme);
    await user.click(screen.getByRole("button", { name: "Open settings" }));
    const reopened = await screen.findByRole("dialog", { name: "Settings" });
    expect(within(reopened).getByRole("button", { name: "Save" })).toBeDisabled();
    await user.click(within(reopened).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("alertdialog", { name: "Discard changes?" })).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Settings" })).not.toBeInTheDocument();
  });

  it("leads a thumbnail cache search in the quick action bar to settings", async () => {
    const user = await renderHome();

    await runQuickAction(user, "thumbnail cache");

    expect(await screen.findByRole("dialog", { name: "Settings" })).toBeInTheDocument();
  });
});
