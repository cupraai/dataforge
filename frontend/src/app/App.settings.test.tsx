import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { installMockBackend } from "@/test/mockBackend";
import { renderApp } from "@/test/renderApp";

async function renderHome() {
  const user = userEvent.setup();
  renderApp();
  await screen.findByRole("button", { name: "View sunset.png" });
  return user;
}

beforeEach(() => {
  installMockBackend();
});

afterEach(() => {
  localStorage.clear();
});

describe("App: settings", () => {
  it("opens from the sidebar and closes without a question", async () => {
    const user = await renderHome();

    await user.click(screen.getByRole("button", { name: "Settings" }));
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
});
