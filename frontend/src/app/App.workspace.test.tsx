import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import * as captionsApi from "@/features/gallery/api/captions";
import { JOB_GROUPS, JOB_TYPES } from "@/features/jobs/lib/jobMeta";
import { HOME_PATH } from "@/test/fixtures";
import { installMockBackend } from "@/test/mockBackend";
import { renderApp } from "@/test/renderApp";

afterEach(() => vi.restoreAllMocks());

async function openInspector(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "View sunset.png" }));
  return screen.findByRole("complementary", { name: "Viewing sunset.png" });
}

describe("App workspace", () => {
  it.each(["its Close button", "Escape"])(
    "keeps the inspected file and caption when folder instructions close with %s",
    async (close) => {
      const user = userEvent.setup();
      installMockBackend();
      renderApp();
      const inspector = await openInspector(user);
      const caption = within(inspector).getByLabelText("Caption for sunset.png");
      await user.clear(caption);
      await user.type(caption, "A lake at sunset");
      const opener = screen.getByRole("button", { name: "Edit instructions" });
      await user.click(opener);
      const instructions = await screen.findByRole("dialog", { name: "Folder instructions" });
      expect(inspector).toBeInTheDocument();
      if (close === "Escape") await user.keyboard("{Escape}");
      else await user.click(within(instructions).getByRole("button", { name: "Close" }));
      await waitFor(() => expect(instructions).not.toBeInTheDocument());
      expect(screen.getByRole("complementary", { name: "Viewing sunset.png" })).toBe(inspector);
      expect(caption).toHaveValue("A lake at sunset");
      await waitFor(() => expect(opener).toHaveFocus());
    },
  );

  it("pages the docked inspector from the gallery and its header", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();
    const inspector = await openInspector(user);
    const counter = inspector.querySelector(".gallery-item-dialog__counter")!;
    const start = counter.textContent;
    expect(start).toMatch(/^\d+ \/ 3$/);
    // Focus stays on the clicked card, outside the inspector.
    expect(inspector).not.toContainElement(document.activeElement as HTMLElement);
    await user.keyboard("{ArrowRight}");
    await waitFor(() =>
      expect(
        screen.queryByRole("complementary", { name: "Viewing sunset.png" }),
      ).not.toBeInTheDocument(),
    );
    const moved = screen.getByRole("complementary", { name: /^Viewing / });
    await user.click(within(moved).getByRole("button", { name: "Previous item" }));
    const back = await screen.findByRole("complementary", { name: "Viewing sunset.png" });
    expect(back.querySelector(".gallery-item-dialog__counter")).toHaveTextContent(start);
  });

  it("remembers the media presentation when reopening files and remounting the app", async () => {
    const user = userEvent.setup();
    installMockBackend();
    const app = renderApp();
    const inspector = await openInspector(user);
    await user.click(within(inspector).getByRole("button", { name: "Expand media view" }));
    const focus = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
    await user.click(within(focus).getByRole("button", { name: "Close" }));
    await user.click(screen.getByRole("button", { name: "View beach.jpg" }));
    const beach = await screen.findByRole("dialog", { name: "Viewing beach.jpg" });
    await user.click(within(beach).getByRole("button", { name: "Close" }));
    await user.click(screen.getByRole("button", { name: "Vacation" }));
    await user.click(await screen.findByRole("button", { name: "View lake.png" }));
    const lake = await screen.findByRole("dialog", { name: "Viewing lake.png" });
    await user.click(within(lake).getByRole("button", { name: "Close" }));
    await user.click(screen.getByRole("button", { name: "Photos" }));
    await screen.findByRole("button", { name: "View sunset.png" });
    app.unmount();
    renderApp();
    await user.click(await screen.findByRole("button", { name: "View sunset.png" }));
    const restored = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
    await user.click(
      within(restored).getByRole("button", { name: "Minimize to caption inspector" }),
    );
    const inline = await screen.findByRole("complementary", { name: "Viewing sunset.png" });
    await user.click(within(inline).getByRole("button", { name: "Close" }));
    expect(await openInspector(user)).toBeInTheDocument();
  });

  it("expands and minimizes the media view with F, but not while typing", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();
    await openInspector(user);

    await user.keyboard("f");
    const focus = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
    const caption = within(focus).getByLabelText("Caption for sunset.png");
    await user.click(caption);
    await user.keyboard("f");
    expect(focus).toBeInTheDocument();
    expect((caption as HTMLTextAreaElement).value).toMatch(/f$/);

    (document.activeElement as HTMLElement).blur();
    await user.keyboard("f");
    expect(await screen.findByRole("complementary", { name: "Viewing sunset.png" })).toBeVisible();
  });

  it("closes the focused inspector with Escape while preserving bulk selection", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();
    const inspector = await openInspector(user);
    await user.keyboard("{Control>}");
    await user.click(screen.getByRole("button", { name: "View waves.mp4" }));
    await user.keyboard("{/Control}");
    await user.click(within(inspector).getByLabelText("Caption for sunset.png"));
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(
        screen.queryByRole("complementary", { name: "Viewing sunset.png" }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("button", { name: "Deselect waves.mp4" })).toBeInTheDocument();
  });
  it("keeps caption drafts when expanding and returning to the inspector", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();
    const inspector = await openInspector(user);
    const caption = within(inspector).getByLabelText("Caption for sunset.png");
    await user.clear(caption);
    await user.type(caption, "A lake at sunset");
    await user.click(within(inspector).getByRole("button", { name: "Expand media view" }));
    const focus = await screen.findByRole("dialog", { name: "Viewing sunset.png" });
    expect(within(focus).getByLabelText("Caption for sunset.png")).toHaveValue("A lake at sunset");
    await user.click(within(focus).getByRole("button", { name: "Minimize to caption inspector" }));
    expect(
      within(
        await screen.findByRole("complementary", { name: "Viewing sunset.png" }),
      ).getByLabelText("Caption for sunset.png"),
    ).toHaveValue("A lake at sunset");
    expect(document.querySelector("main")).not.toHaveAttribute("inert");
    expect(document.body).not.toHaveClass("gallery-item-dialog-open");
  });

  it("waits for caption saving before inspecting another file", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();
    const inspector = await openInspector(user);
    const original = captionsApi.saveCaption;
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const save = vi
      .spyOn(captionsApi, "saveCaption")
      .mockImplementation(async (path, text, options) => {
        await pending;
        return original(path, text, options);
      });
    const caption = within(inspector).getByLabelText("Caption for sunset.png");
    await user.clear(caption);
    await user.type(caption, "A lakeside sunset");
    await user.click(screen.getByRole("button", { name: "View beach.jpg" }));
    expect(save).toHaveBeenCalled();
    expect(inspector).toBeInTheDocument();
    finish();
    await screen.findByRole("complementary", { name: "Viewing beach.jpg" });
    expect(save.mock.calls.at(-1)?.[1]).toBe("A lakeside sunset");
  });

  it.each([
    ["Retry and continue", "a folder", "Vacation", "button", "View lake.png"],
    ["Discard and continue", "a folder", "Vacation", "button", "View lake.png"],
    ["Retry and continue", "a card", "View beach.jpg", "complementary", "Viewing beach.jpg"],
    ["Discard and continue", "a card", "View beach.jpg", "complementary", "Viewing beach.jpg"],
  ] as const)(
    "retains a failed draft until %s before opening %s",
    async (choice, _target, trigger, arrivedRole, arrived) => {
      const user = userEvent.setup();
      installMockBackend();
      renderApp();
      const inspector = await openInspector(user);
      const save = vi
        .spyOn(captionsApi, "saveCaption")
        .mockRejectedValue(new Error("Write failed"));
      const caption = within(inspector).getByLabelText("Caption for sunset.png");
      await user.clear(caption);
      await user.type(caption, "Unsaved lake caption");
      await user.click(screen.getByRole("button", { name: trigger }));
      await screen.findByText(/The caption could not be saved/);
      expect(caption).toHaveValue("Unsaved lake caption");
      expect(inspector).toBeInTheDocument();
      expect(screen.queryByRole(arrivedRole, { name: arrived })).not.toBeInTheDocument();
      save.mockRestore();
      await user.click(screen.getByRole("button", { name: choice }));
      await screen.findByRole(arrivedRole, { name: arrived });
    },
  );

  it("lists the grouped tools and restores trigger focus on close", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();
    const trigger = await screen.findByRole("button", { name: "Tools" });
    await user.click(trigger);
    const drawer = await screen.findByRole("menu", { name: "Tools" });
    expect(within(drawer).getAllByRole("menuitem")).toHaveLength(JOB_TYPES.length);
    expect(within(drawer).getAllByRole("group")).toHaveLength(JOB_GROUPS.length);
    expect(within(drawer).queryByRole("searchbox")).not.toBeInTheDocument();
    expect(
      within(drawer).queryByRole("menuitem", { name: "Folder instructions" }),
    ).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("sends only the filtered media paths to a bulk job", async () => {
    const user = userEvent.setup();
    const { requestsTo } = installMockBackend();
    renderApp();
    const search = await screen.findByRole("searchbox", {
      name: "Search files and folders by name or caption",
    });
    await user.type(search, "sunset.png");
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "View beach.jpg" })).not.toBeInTheDocument(),
    );
    await user.click(screen.getByRole("button", { name: "Tools" }));
    await user.click(screen.getByRole("menuitem", { name: /^Set captions/ }));
    const dialog = await screen.findByRole("dialog", { name: "Set captions" });
    await user.type(within(dialog).getByRole("textbox"), "A dataset caption");
    await user.click(within(dialog).getByRole("button", { name: "Set captions" }));

    const url = `/api/automation/set-captions?path=${encodeURIComponent(HOME_PATH)}`;
    await waitFor(() => expect(requestsTo(url, "POST")).toHaveLength(1));
    const [[, init]] = requestsTo(url, "POST");
    expect(JSON.parse(init?.body as string).paths).toEqual([`${HOME_PATH}\\sunset.png`]);
  });

  it("uses visible results for bulk tools and disables empty scopes in the command palette", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();
    const search = await screen.findByRole("searchbox", {
      name: "Search files and folders by name or caption",
    });
    await user.type(search, "sunset.png");
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "View beach.jpg" })).not.toBeInTheDocument(),
    );
    const tools = screen.getByRole("button", { name: "Tools" });
    await user.click(tools);
    await user.click(screen.getByRole("menuitem", { name: /^Auto-caption/ }));
    const dialog = await screen.findByRole("dialog", { name: "Auto-caption" });
    expect(dialog).toHaveTextContent("Matching 1 file in Photos");
    await user.keyboard("{Escape}");
    await user.clear(search);
    await user.type(search, "no matching media");
    await user.click(tools);
    await waitFor(() =>
      expect(screen.getByRole("menuitem", { name: /^Auto-caption/ })).toBeDisabled(),
    );
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("button", { name: /Commands/ })).not.toBeInTheDocument();
    await user.keyboard("{Control>}p{/Control}");
    const palette = await screen.findByRole("dialog", { name: "Quick actions" });
    await user.type(within(palette).getByRole("combobox"), "Auto-caption");
    expect(within(palette).getByRole("option", { name: /Auto-caption/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("focuses toolbar search with Ctrl+F and filters while the docked inspector stays open", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();
    const inspector = await openInspector(user);
    await user.click(within(inspector).getByLabelText("Caption for sunset.png"));

    await user.keyboard("{Control>}f{/Control}");

    const search = screen.getByRole("searchbox", {
      name: "Search files and folders by name or caption",
    });
    expect(search).toHaveFocus();

    await user.keyboard("sunset");
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "View beach.jpg" })).not.toBeInTheDocument(),
    );
    expect(screen.queryByRole("button", { name: "View waves.mp4" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "View sunset.png" })).toBeInTheDocument();
    expect(screen.getByRole("complementary", { name: "Viewing sunset.png" })).toBe(inspector);
  });
});
