import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { installMockBackend } from "@/test/mockBackend";
import { renderApp } from "@/test/renderApp";

const ORDER = ["beach.jpg", "sunset.png", "waves.mp4"];

async function waitForHomeFolder() {
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "View beach.jpg" })).toBeInTheDocument();
  });
}

function card(name: string) {
  return screen.getByRole("button", { name: new RegExp(`^(View|Select|Deselect) ${name}$`) });
}

function selectedNames() {
  return ORDER.filter((name) => card(name).getAttribute("aria-pressed") === "true");
}

afterEach(() => {
  localStorage.clear();
});

describe("App: modifier-click selection", () => {
  it("enters selection mode and selects the item on Ctrl+click without opening it", async () => {
    installMockBackend();
    renderApp();
    await waitForHomeFolder();

    fireEvent.click(card("sunset.png"), { ctrlKey: true });

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Exit selection mode" })).toBeInTheDocument();
    });
    expect(selectedNames()).toEqual(["sunset.png"]);
    expect(screen.queryByRole("dialog", { name: /sunset\.png/ })).not.toBeInTheDocument();
  });

  it("selects everything between the last-clicked item and a Shift+click", async () => {
    installMockBackend();
    renderApp();
    await waitForHomeFolder();

    fireEvent.click(card("beach.jpg"), { ctrlKey: true });
    await waitFor(() => {
      expect(selectedNames()).toEqual(["beach.jpg"]);
    });

    fireEvent.click(card("waves.mp4"), { shiftKey: true });

    await waitFor(() => {
      expect(selectedNames()).toEqual(ORDER);
    });
  });

  it("re-measures from the same anchor on a second Shift+click", async () => {
    installMockBackend();
    renderApp();
    await waitForHomeFolder();

    fireEvent.click(card("beach.jpg"), { ctrlKey: true });
    await waitFor(() => {
      expect(selectedNames()).toEqual(["beach.jpg"]);
    });

    fireEvent.click(card("waves.mp4"), { shiftKey: true });
    await waitFor(() => {
      expect(selectedNames()).toEqual(ORDER);
    });

    fireEvent.click(card("sunset.png"), { shiftKey: true });

    await waitFor(() => {
      expect(selectedNames()).toEqual(ORDER);
    });
  });
});

describe("App: select-all shortcut", () => {
  it("enters selection mode and selects every visible file on Ctrl+A", async () => {
    installMockBackend();
    renderApp();
    await waitForHomeFolder();

    fireEvent.keyDown(window, { key: "a", ctrlKey: true });

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Exit selection mode" })).toBeInTheDocument();
    });
    expect(selectedNames()).toEqual(ORDER);
    expect(screen.getByRole("toolbar", { name: "Selection" })).toHaveTextContent("3selected");
  });
});

describe("App: Ctrl+Z", () => {
  it("restores a file deleted to the Recycle Bin, once the toast is gone too", async () => {
    const user = userEvent.setup();
    const { requestsTo } = installMockBackend({ recycleOnDelete: true });
    renderApp();
    await waitForHomeFolder();

    fireEvent.click(card("sunset.png"), { ctrlKey: true });
    await user.click(screen.getByRole("button", { name: "Delete selected files" }));
    const confirmDialog = await screen.findByRole("alertdialog", { name: "Delete file?" });
    await user.click(within(confirmDialog).getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("Deleted sunset.png.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Dismiss notification" }));
    await waitFor(() => expect(screen.queryByText("Deleted sunset.png.")).not.toBeInTheDocument());
    expect(requestsTo("/api/media/restore", "POST")).toHaveLength(0);

    await user.keyboard("{Control>}z{/Control}");

    expect(await screen.findByText("Undone: Deleted sunset.png.")).toBeInTheDocument();
    await waitFor(() => expect(requestsTo("/api/media/restore", "POST")).toHaveLength(1));
  });
});
