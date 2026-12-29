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

/** Opens the open folder's Instructions tab and leaves an unsaved system prompt draft. */
async function draftInstructions(user: ReturnType<typeof userEvent.setup>, inherited: boolean) {
  await user.click(await screen.findByRole("tab", { name: "Instructions" }));
  const view = await screen.findByRole("region", { name: "Folder instructions" });
  if (inherited) {
    await within(view).findByRole("textbox", { name: "System prompt" });
    await user.click(within(view).getByRole("button", { name: "Customize for this folder" }));
  }
  const editor = await within(view).findByRole("textbox", { name: "System prompt" });
  await waitFor(() => expect(editor).toBeEnabled());
  await user.clear(editor);
  await user.type(editor, "Unsaved draft.");
  return { view, editor };
}

describe("App: captions", () => {
  it("lets a subfolder start its own system prompt from the one it inherits", async () => {
    const user = userEvent.setup();
    const { fetchMock } = installMockBackend();
    renderApp();

    await user.click(await screen.findByRole("button", { name: /Vacation/ }));
    await user.click(await screen.findByRole("tab", { name: "Instructions" }));

    const view = await screen.findByRole("region", { name: "Folder instructions" });
    const editor = await within(view).findByRole("textbox", { name: "System prompt" });
    expect(editor).toHaveValue(`${HOME_SYSPROMPT}\n`);
    expect(editor).toBeDisabled();
    await user.hover(within(view).getByText("Inherited from Photos"));
    expect(await screen.findByRole("tooltip")).toHaveTextContent(`${HOME_PATH}\\.sysprompt`);

    await user.click(within(view).getByRole("button", { name: "Customize for this folder" }));
    await user.click(within(view).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      const saved = fetchMock.mock.calls.find(
        ([input, init]) => String(input).startsWith("/api/sysprompt") && init?.method === "PUT",
      );
      expect(saved).toBeDefined();
      expect(new URL(String(saved?.[0]), "http://localhost").searchParams.get("path")).toBe(
        VACATION_PATH,
      );
    });
    expect(await within(view).findByText("own file")).toBeInTheDocument();
  });

  it("keeps the instructions draft and address on Back until discard is confirmed", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();
    await openVacation(user);
    const { editor } = await draftInstructions(user, true);
    expect(window.location.pathname).toBe("/instructions");

    act(() => window.history.back());
    await screen.findByRole("alertdialog", { name: "Discard changes?" });
    await user.keyboard("{Escape}");

    await waitFor(() =>
      expect(screen.queryByRole("alertdialog", { name: "Discard changes?" })).toBeNull(),
    );
    expect(window.location.pathname).toBe("/instructions");
    expect(folder()).toBe(VACATION_PATH);
    expect(editor).toHaveValue("Unsaved draft.");
    await waitFor(() => expect(editor).toHaveFocus());

    act(() => window.history.back());
    const prompt = await screen.findByRole("alertdialog", { name: "Discard changes?" });
    await user.click(within(prompt).getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(window.location.pathname).toBe("/"));
    expect(folder()).toBe(VACATION_PATH);
  });

  it("keeps the instructions draft and address on Forward until discard is confirmed", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();
    await screen.findByRole("button", { name: "View sunset.png" });
    await user.click(screen.getByRole("tab", { name: "Instructions" }));
    await screen.findByRole("region", { name: "Folder instructions" });
    await user.click(screen.getByRole("tab", { name: /^Files/ }));
    await screen.findByRole("button", { name: "View sunset.png" });
    act(() => window.history.back());
    const view = await screen.findByRole("region", { name: "Folder instructions" });
    const editor = await within(view).findByRole("textbox", { name: "System prompt" });
    await waitFor(() => expect(editor).toBeEnabled());
    await user.clear(editor);
    await user.type(editor, "Unsaved draft.");

    act(() => window.history.forward());
    const kept = await screen.findByRole("alertdialog", { name: "Discard changes?" });
    await user.click(within(kept).getByRole("button", { name: "Keep editing" }));

    await waitFor(() =>
      expect(screen.queryByRole("alertdialog", { name: "Discard changes?" })).toBeNull(),
    );
    expect(window.location.pathname).toBe("/instructions");
    expect(editor).toHaveValue("Unsaved draft.");

    act(() => window.history.forward());
    const prompt = await screen.findByRole("alertdialog", { name: "Discard changes?" });
    await user.click(within(prompt).getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(window.location.pathname).toBe("/"));
  });

  it("switches between System prompt and Caption rules without discarding drafts", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();

    const { view, editor: sysprompt } = await draftInstructions(user, false);
    expect(sysprompt).toHaveValue("Unsaved draft.");

    await user.click(within(view).getByRole("tab", { name: "Caption rules" }));
    expect(screen.queryByRole("alertdialog", { name: "Discard changes?" })).toBeNull();

    await user.click(await within(view).findByRole("button", { name: "Create instructions" }));
    const rules = await within(view).findByRole("textbox", { name: "Caption rules" });
    await user.type(rules, "words:\n  max: 1");
    expect(await within(view).findByText("more than 1 word")).toBeInTheDocument();

    await user.click(within(view).getByRole("tab", { name: "System prompt, unsaved" }));
    expect(screen.queryByRole("alertdialog", { name: "Discard changes?" })).toBeNull();
    expect(within(view).getByRole("tab", { name: "Caption rules, unsaved" })).toBeInTheDocument();
    expect(within(view).getByRole("textbox", { name: "System prompt" })).toHaveValue(
      "Unsaved draft.",
    );

    // Leaving Instructions still guards both unsaved documents together.
    await user.click(screen.getByRole("tab", { name: /^Files/ }));
    const prompt = await screen.findByRole("alertdialog", { name: "Discard changes?" });
    expect(prompt).toHaveTextContent(
      "Your changes to the system prompt and caption rules will be lost.",
    );
    await user.click(within(prompt).getByRole("button", { name: "Keep editing" }));
    expect(screen.getByRole("region", { name: "Folder instructions" })).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /^Files/ }));
    const discard = await screen.findByRole("alertdialog", { name: "Discard changes?" });
    await user.click(within(discard).getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(window.location.pathname).toBe("/"));
  });

  it("keeps the gallery dialog open after captioning on the missing-caption filter", async () => {
    const user = userEvent.setup();
    const { fetchMock } = installMockBackend();
    renderApp();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "View beach.jpg" })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Filter media" }));
    await user.click(await screen.findByRole("button", { name: /Missing caption \(\d+\)/ }));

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
