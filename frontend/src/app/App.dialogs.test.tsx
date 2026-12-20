import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vite-plus/test";
import { HOME_PATH, homeFolder } from "@/test/fixtures";
import { installMockBackend } from "@/test/mockBackend";
import { renderApp } from "@/test/renderApp";

async function openLintDialog(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: /^Tools$/ }));
  await user.click(screen.getByRole("menuitem", { name: /Lint captions/ }));
  return screen.findByRole("dialog", { name: "Lint captions" });
}

async function openAutoCaptionDialog(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "Tools" }));
  await user.click(screen.getByRole("menuitem", { name: /^Auto-caption/ }));
  return screen.findByRole("dialog", { name: "Auto-caption" });
}

describe("App: dialogs", () => {
  it("lists a folder opened from the gallery under recent folders in the sidebar", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();

    await user.click(await screen.findByRole("button", { name: /Vacation/ }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "View lake.png" })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Photos" }));

    const recentSection = await screen.findByRole("region", { name: "Recent folders" });
    expect(
      await within(recentSection).findByRole("button", { name: "Vacation" }),
    ).toBeInTheDocument();
  });

  it("scopes a job dialog to the selection when one is active", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();

    await user.click(await screen.findByRole("button", { name: "Select" }));
    await user.click(screen.getByRole("button", { name: "Select sunset.png" }));

    const dialog = await openAutoCaptionDialog(user);
    expect(dialog.querySelector(".dialog-scope__line")).toHaveTextContent(
      "1 selected file in Photos",
    );
  });

  it("keeps linting disabled while no caption rules apply to the folder", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();

    const dialog = await openLintDialog(user);
    expect(dialog.querySelector(".dialog-scope__line")).toHaveTextContent(
      /^Matching \d+ files? in Photos$/,
    );
    await within(dialog).findByText(/applies to this folder yet/);
    expect(within(dialog).getByRole("button", { name: "Lint captions" })).toBeDisabled();
  });

  it("writes missing caption rules over the lint dialog, which then can run", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();

    const dialog = await openLintDialog(user);
    await user.click(
      await within(dialog).findByRole("button", { name: "Open Folder instructions" }),
    );
    const editor = await screen.findByRole("dialog", { name: "Folder instructions" });
    // The lint dialog waits underneath instead of closing.
    expect(dialog).toBeInTheDocument();
    expect(dialog.closest("[inert]")).not.toBeNull();
    await user.click(await within(editor).findByRole("button", { name: "Use template" }));
    await user.click(within(editor).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Folder instructions" })).toBeNull();
    });
    await waitFor(() => {
      expect(within(dialog).getByRole("button", { name: "Lint captions" })).toBeEnabled();
    });
  });

  it("lints once caption rules were written in the folder instructions", async () => {
    const user = userEvent.setup();
    const { fetchMock } = installMockBackend();
    renderApp();

    await user.click(await screen.findByRole("button", { name: "Edit instructions" }));
    const editor = await screen.findByRole("dialog", { name: "Folder instructions" });
    await user.click(within(editor).getByRole("tab", { name: "Caption rules" }));
    await user.click(await within(editor).findByRole("button", { name: "Use template" }));
    await user.click(within(editor).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Folder instructions" })).toBeNull();
    });

    const ready = await openLintDialog(user);
    expect(await within(ready).findByText(".captionrules")).toBeInTheDocument();
    await user.click(within(ready).getByRole("button", { name: "Lint captions" }));

    await waitFor(() => {
      const calls = fetchMock.mock.calls.map(([input, init]) => {
        const requestUrl =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        return `${(init?.method ?? "GET").toUpperCase()} ${new URL(requestUrl, "http://localhost").pathname}`;
      });
      const saved = calls.indexOf("PUT /api/caption-rules");
      const started = calls.indexOf("POST /api/automation/check-caption-rules");
      expect(saved).toBeGreaterThanOrEqual(0);
      expect(started).toBeGreaterThan(saved);
    });
  });

  it("offers to edit the instructions once the folder has caption rules of its own", async () => {
    const user = userEvent.setup();
    const withoutSysprompt = { ...homeFolder, has_sysprompt: false, sysprompt_applies: false };
    installMockBackend({
      folderByPath: { undefined: withoutSysprompt, [HOME_PATH]: withoutSysprompt },
    });
    renderApp();

    await user.click(await screen.findByRole("button", { name: "Create instructions" }));
    const editor = await screen.findByRole("dialog", { name: "Folder instructions" });
    await user.click(within(editor).getByRole("tab", { name: "Caption rules" }));
    await user.click(await within(editor).findByRole("button", { name: "Use template" }));
    await user.click(within(editor).getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("button", { name: "Edit instructions" })).toBeInTheDocument();
  });

  it("returns focus to Tools once a changed auto-caption form is closed and discarded", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();

    const dialog = await openAutoCaptionDialog(user);
    await user.click(within(dialog).getByRole("checkbox", { name: "Caption audio" }));
    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    const confirmation = await screen.findByRole("alertdialog", { name: "Discard changes?" });
    await user.click(within(confirmation).getByRole("button", { name: "Discard" }));

    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole("button", { name: "Tools" })).toHaveFocus());
  });

  it("asks for confirmation before starting an auto-caption job", async () => {
    const user = userEvent.setup();
    const { fetchMock } = installMockBackend();
    renderApp();

    const dialog = await openAutoCaptionDialog(user);
    expect(dialog.querySelector(".dialog-scope__line")).toHaveTextContent(
      /^Matching \d+ files? in Photos$/,
    );

    expect(await screen.findByRole("radio", { name: "High" })).toBeChecked();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([input, init]) => {
        const requestUrl =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        return (
          new URL(requestUrl, "http://localhost").pathname === "/api/automation/auto-caption" &&
          (init?.method ?? "GET").toUpperCase() === "POST"
        );
      }),
    ).toBe(false);

    await openAutoCaptionDialog(user);

    const offRadio = await screen.findByRole("radio", { name: "Off" });
    await user.click(offRadio);
    expect(offRadio).toBeChecked();

    const audioCheckbox = screen.getByRole("checkbox", { name: "Caption audio" });
    expect(audioCheckbox).not.toBeChecked();
    await user.click(audioCheckbox);

    await user.click(screen.getByRole("button", { name: /Start auto-caption/i }));

    await waitFor(() => {
      const autoCalls = fetchMock.mock.calls.filter(([input, init]) => {
        const requestUrl =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        const url = new URL(requestUrl, "http://localhost");
        return (
          url.pathname === "/api/automation/auto-caption" &&
          (init?.method ?? "GET").toUpperCase() === "POST"
        );
      });
      expect(autoCalls.length).toBeGreaterThan(0);
      const last = autoCalls[autoCalls.length - 1];
      const init = last[1];
      const body = init?.body ? JSON.parse(init.body as string) : {};
      expect(body.thinking).toBe("off");
      expect(body.caption_audio).toBe(true);
    });
  });
});
