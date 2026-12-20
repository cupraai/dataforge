import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vite-plus/test";
import { HOME_PATH, HOME_SYSPROMPT, VACATION_PATH } from "@/test/fixtures";
import { installMockBackend } from "@/test/mockBackend";
import { renderApp } from "@/test/renderApp";

const folder = () => new URLSearchParams(window.location.search).get("path");

async function openVacation(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: /Vacation/ }));
  await waitFor(() => expect(folder()).toBe(VACATION_PATH));
}

/** Opens the open folder's instructions and leaves an unsaved system prompt draft. */
async function draftInstructions(user: ReturnType<typeof userEvent.setup>, inherited: boolean) {
  await user.click(await screen.findByRole("button", { name: /^(Edit|Create) instructions$/ }));
  const dialog = await screen.findByRole("dialog", { name: "Folder instructions" });
  if (inherited) {
    await within(dialog).findByRole("textbox", { name: "System prompt" });
    await user.click(within(dialog).getByRole("button", { name: "Customize for this folder" }));
  }
  const editor = await within(dialog).findByRole("textbox", { name: "System prompt" });
  await waitFor(() => expect(editor).toBeEnabled());
  await user.clear(editor);
  await user.type(editor, "Unsaved draft.");
  return { dialog, editor };
}

describe("App: captions", () => {
  it("lets a subfolder start its own system prompt from the one it inherits", async () => {
    const user = userEvent.setup();
    const { fetchMock } = installMockBackend();
    renderApp();

    await user.click(await screen.findByRole("button", { name: /Vacation/ }));
    await user.click(await screen.findByRole("button", { name: "Create instructions" }));

    const dialog = await screen.findByRole("dialog", { name: "Folder instructions" });
    const editor = await within(dialog).findByRole("textbox", { name: "System prompt" });
    expect(editor).toHaveValue(`${HOME_SYSPROMPT}\n`);
    expect(editor).toBeDisabled();
    await user.hover(within(dialog).getByText("..\\.sysprompt"));
    expect(await screen.findByRole("tooltip")).toHaveTextContent(`${HOME_PATH}\\.sysprompt`);

    await user.click(within(dialog).getByRole("button", { name: "Customize for this folder" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("button", { name: "Edit instructions" })).toBeInTheDocument();
    const saved = fetchMock.mock.calls.find(
      ([input, init]) => String(input).startsWith("/api/sysprompt") && init?.method === "PUT",
    );
    expect(new URL(String(saved?.[0]), "http://localhost").searchParams.get("path")).toBe(
      VACATION_PATH,
    );
  });

  it("keeps the instructions draft and the address on Back until the discard is confirmed", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();
    await openVacation(user);
    const { dialog, editor } = await draftInstructions(user, true);

    act(() => window.history.back());
    await screen.findByRole("alertdialog", { name: "Discard changes?" });
    await user.keyboard("{Escape}");

    await waitFor(() =>
      expect(screen.queryByRole("alertdialog", { name: "Discard changes?" })).toBeNull(),
    );
    expect(folder()).toBe(VACATION_PATH);
    expect(editor).toHaveValue("Unsaved draft.");
    await waitFor(() => expect(editor).toHaveFocus());

    act(() => window.history.back());
    const prompt = await screen.findByRole("alertdialog", { name: "Discard changes?" });
    await user.click(within(prompt).getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(folder()).toBe(HOME_PATH));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
  });

  it("keeps the instructions draft when Forward is kept, and moves on once discarded", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();
    await openVacation(user);
    act(() => window.history.back());
    await waitFor(() => expect(folder()).toBe(HOME_PATH));
    const { dialog, editor } = await draftInstructions(user, false);

    act(() => window.history.forward());
    const kept = await screen.findByRole("alertdialog", { name: "Discard changes?" });
    await user.click(within(kept).getByRole("button", { name: "Keep editing" }));

    await waitFor(() =>
      expect(screen.queryByRole("alertdialog", { name: "Discard changes?" })).toBeNull(),
    );
    expect(folder()).toBe(HOME_PATH);
    expect(editor).toHaveValue("Unsaved draft.");

    act(() => window.history.forward());
    const prompt = await screen.findByRole("alertdialog", { name: "Discard changes?" });
    await user.click(within(prompt).getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(folder()).toBe(VACATION_PATH));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
  });

  it("opens the folder instructions and edits the system prompt", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Edit instructions" })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Edit instructions" }));

    const dialog = await screen.findByRole("dialog", { name: "Folder instructions" });
    const editor = await within(dialog).findByRole("textbox", { name: "System prompt" });
    expect(
      within(dialog).getByRole("heading", { name: "Folder instructions" }),
    ).toBeInTheDocument();
    expect(editor).toHaveValue(`${HOME_SYSPROMPT}\n`);

    await user.clear(editor);
    await user.type(editor, "New folder prompt.");

    await waitFor(() => {
      expect(editor).toHaveValue("New folder prompt.");
    });
  });

  it("keeps the gallery dialog open after captioning on the missing-caption filter", async () => {
    const user = userEvent.setup();
    const { fetchMock } = installMockBackend();
    renderApp();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "View beach.jpg" })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Filter media" }));
    await user.click(await screen.findByRole("menuitemradio", { name: /Missing caption \(\d+\)/ }));

    await user.click(screen.getByRole("button", { name: "View beach.jpg" }));

    const dialog = await screen.findByRole("complementary", { name: "Viewing beach.jpg" });
    const caption = within(dialog).getByRole("textbox", { name: "Caption for beach.jpg" });
    await user.type(caption, "Sandy shoreline at dusk.");

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/api/caption"),
        expect.objectContaining({ method: "PUT" }),
      );
    });

    expect(screen.getByRole("complementary", { name: "Viewing beach.jpg" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "View beach.jpg" })).not.toBeInTheDocument();
  });
});
