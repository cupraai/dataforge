import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vite-plus/test";
import { HOME_PATH, homeFolder } from "@/test/fixtures";
import { installMockBackend } from "@/test/mockBackend";
import { renderApp } from "@/test/renderApp";

async function openJobSheet(user: ReturnType<typeof userEvent.setup>, jobLabel?: string) {
  await user.click((await screen.findAllByRole("button", { name: "Run job" }))[0]);
  const dialog = await screen.findByRole("dialog", { name: "Run a job" });
  if (jobLabel) {
    await user.click(within(dialog).getByRole("option", { name: jobLabel }));
  }
  return dialog;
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

  it("scopes the job sheet to the selection when one is active", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();

    await user.click(await screen.findByRole("checkbox", { name: "Select sunset.png" }));

    const dialog = await openJobSheet(user, "Auto-caption");
    const files = within(dialog).getByRole("radiogroup", { name: "Files" });
    expect(within(files).getByRole("radio", { name: /^Selected\s*1$/ })).toBeChecked();
  });

  it("opens the Instructions tab to write missing caption rules, then lints", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();

    const dialog = await openJobSheet(user, "Lint captions");
    await user.click(await within(dialog).findByRole("button", { name: "Edit rules" }));
    const editor = await screen.findByRole("region", { name: "Folder instructions" });
    expect(screen.queryByRole("dialog", { name: "Run a job" })).toBeNull();
    await user.click(await within(editor).findByRole("button", { name: "Use template" }));
    await user.click(within(editor).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(within(editor).getByRole("button", { name: "Save" })).toBeDisabled();
    });

    const ready = await openJobSheet(user, "Lint captions");
    await waitFor(() => {
      expect(within(ready).getByRole("button", { name: /^Run on/ })).toBeEnabled();
    });
  });

  it("lints once caption rules were written in the Instructions tab", async () => {
    const user = userEvent.setup();
    const { fetchMock } = installMockBackend();
    renderApp();

    await user.click(await screen.findByRole("tab", { name: "Instructions" }));
    const editor = await screen.findByRole("region", { name: "Folder instructions" });
    await user.click(within(editor).getByRole("tab", { name: "Caption rules" }));
    await user.click(await within(editor).findByRole("button", { name: "Use template" }));
    await user.click(within(editor).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(within(editor).getByRole("button", { name: "Save" })).toBeDisabled();
    });

    const ready = await openJobSheet(user, "Lint captions");
    expect(await within(ready).findByText(/repeated_phrases/)).toBeInTheDocument();
    await user.click(within(ready).getByRole("button", { name: /^Run on/ }));

    await waitFor(() => {
      const calls = fetchMock.mock.calls.map(([input, init]) => {
        const requestUrl =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        return `${(init?.method ?? "GET").toUpperCase()} ${new URL(requestUrl, "http://localhost").pathname}`;
      });
      const saved = calls.indexOf("PUT /api/caption-rules");
      const started = calls.indexOf("POST /api/operations/check_caption_rules/start");
      expect(saved).toBeGreaterThanOrEqual(0);
      expect(started).toBeGreaterThan(saved);
    });
  });

  it("shows the local file state once the folder has caption rules of its own", async () => {
    const user = userEvent.setup();
    const withoutSysprompt = { ...homeFolder, has_sysprompt: false, sysprompt_applies: false };
    installMockBackend({
      folderByPath: { undefined: withoutSysprompt, [HOME_PATH]: withoutSysprompt },
    });
    renderApp();

    await user.click(await screen.findByRole("tab", { name: "Instructions" }));
    const editor = await screen.findByRole("region", { name: "Folder instructions" });
    await user.click(within(editor).getByRole("tab", { name: "Caption rules" }));
    await user.click(await within(editor).findByRole("button", { name: "Use template" }));
    await user.click(within(editor).getByRole("button", { name: "Save" }));

    expect(await within(editor).findByText("own file")).toBeInTheDocument();
  });

  it("returns focus to Run job once a changed auto-caption form is closed and discarded", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();

    const dialog = await openJobSheet(user, "Auto-caption");
    await user.click(within(dialog).getByRole("checkbox", { name: /^Caption audio/ }));
    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    const confirmation = await screen.findByRole("alertdialog", { name: "Discard changes?" });
    await user.click(within(confirmation).getByRole("button", { name: "Discard" }));

    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole("button", { name: "Run job" })).toHaveFocus());
  });

  it("asks for confirmation before starting an auto-caption job", async () => {
    const user = userEvent.setup();
    const { fetchMock } = installMockBackend();
    renderApp();

    const dialog = await openJobSheet(user, "Auto-caption");
    const files = within(dialog).getByRole("radiogroup", { name: "Files" });
    expect(within(files).getByRole("radio", { name: /^Whole folder\s*3$/ })).toBeChecked();

    expect(await screen.findByRole("radio", { name: "High" })).toBeChecked();

    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(
      fetchMock.mock.calls.some(([input, init]) => {
        const requestUrl =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        return (
          new URL(requestUrl, "http://localhost").pathname ===
            "/api/operations/auto_caption/start" && (init?.method ?? "GET").toUpperCase() === "POST"
        );
      }),
    ).toBe(false);

    const reopened = await openJobSheet(user, "Auto-caption");

    const offRadio = await within(reopened).findByRole("radio", { name: "Off" });
    await user.click(offRadio);
    expect(offRadio).toBeChecked();

    const audioCheckbox = within(reopened).getByRole("checkbox", { name: /^Caption audio/ });
    expect(audioCheckbox).not.toBeChecked();
    await user.click(audioCheckbox);

    await user.click(within(reopened).getByRole("button", { name: /^Run on/ }));

    await waitFor(() => {
      const autoCalls = fetchMock.mock.calls.filter(([input, init]) => {
        const requestUrl =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        const url = new URL(requestUrl, "http://localhost");
        return (
          url.pathname === "/api/operations/auto_caption/start" &&
          (init?.method ?? "GET").toUpperCase() === "POST"
        );
      });
      expect(autoCalls.length).toBeGreaterThan(0);
      const last = autoCalls[autoCalls.length - 1];
      const init = last[1];
      const body = init?.body ? JSON.parse(init.body as string) : {};
      expect(body.settings?.thinking).toBe("off");
      expect(body.settings?.caption_audio).toBe(true);
    });
  });
});
