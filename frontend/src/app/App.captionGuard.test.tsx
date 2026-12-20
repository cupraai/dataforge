import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import * as captionsApi from "@/features/gallery/api/captions";
import { HOME_PATH, VACATION_PATH } from "@/test/fixtures";
import { installMockBackend } from "@/test/mockBackend";
import { renderApp } from "@/test/renderApp";

const SUNSET_PATH = `${HOME_PATH}\\sunset.png`;
const ORIGINAL_CAPTION = "Golden hour over the lake";

afterEach(() => vi.restoreAllMocks());

type User = ReturnType<typeof userEvent.setup>;

async function openInspector(user: User) {
  await user.click(await screen.findByRole("button", { name: "View sunset.png" }));
  return screen.findByRole("complementary", { name: "Viewing sunset.png" });
}

async function replaceCaption(inspector: HTMLElement, user: User, text: string) {
  const caption = within(inspector).getByLabelText("Caption for sunset.png");
  await user.clear(caption);
  await user.type(caption, text);
  return caption;
}

/** Whether a reload or tab close right now would ask the browser to warn first. */
function reloadIsGuarded() {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

/** Saves hang until `release` is called; the first `failures` saves are refused outright. */
function stallCaptionSaves(failures = 0) {
  const original = captionsApi.saveCaption;
  let release!: () => void;
  const stalled = new Promise<void>((resolve) => {
    release = resolve;
  });
  let failed = 0;
  const save = vi
    .spyOn(captionsApi, "saveCaption")
    .mockImplementation(async (path, text, options) => {
      if (failed < failures) {
        failed += 1;
        throw new Error("Write failed");
      }
      await stalled;
      return original(path, text, options);
    });
  return { save, release };
}

/** A whole UI settings reply, as the server sends it, with only `actions` on the cards. */
function uiSettingsWithCardActions(actions: string[]) {
  return {
    show_automation_specs: false,
    theme: "system",
    keep_candidate_metadata: true,
    jobs_drawer_filters: { job_types: [], status: "all", folder: "all" },
    gallery_cards: {
      small_caption_lines: 2,
      large_caption_lines: 4,
      megapixels: true,
      large_aspect_ratio: true,
      list_caption_preview: false,
      badges: "full",
      card_actions: actions,
    },
    editor: {
      line_wrap: true,
      line_numbers: false,
      caption_spellcheck: false,
      caption_spellcheck_language: "en",
      caption_suggestions: false,
    },
    folder_cover: "newest",
    desktop_notifications: false,
    desktop_notification_level: "all",
  };
}

const currentPath = () => new URLSearchParams(window.location.search).get("path");

/** Opens the home folder with Vacation one history step in `direction`. */
async function homeWithVacation(user: User, direction: "back" | "forward") {
  if (direction === "back") {
    window.history.replaceState(null, "", `/?path=${encodeURIComponent(VACATION_PATH)}`);
    renderApp();
    await screen.findByRole("button", { name: "View lake.png" });
    await user.click(screen.getByRole("button", { name: "Photos" }));
  } else {
    renderApp();
    await user.click(await screen.findByRole("button", { name: "Vacation" }));
    await screen.findByRole("button", { name: "View lake.png" });
    act(() => window.history.back());
  }
  await screen.findByRole("button", { name: "View sunset.png" });
  await waitFor(() => expect(currentPath()).toBe(HOME_PATH));
}

describe("App: caption guard", () => {
  it("guards a reload while a reverted caption waits on an older save, until it is saved", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();
    const inspector = await openInspector(user);
    expect(reloadIsGuarded()).toBe(false);
    const { save, release } = stallCaptionSaves();

    await replaceCaption(inspector, user, "First draft");
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const caption = await replaceCaption(inspector, user, ORIGINAL_CAPTION);
    expect(reloadIsGuarded()).toBe(true);

    release();
    await waitFor(() => expect(save.mock.calls.at(-1)?.[1]).toBe(ORIGINAL_CAPTION));
    await waitFor(() => expect(reloadIsGuarded()).toBe(false));
    expect(caption).toHaveValue(ORIGINAL_CAPTION);
  });

  it("disables Discard and continue while an autosave writes, then continues with it", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderApp();
    const inspector = await openInspector(user);
    const { save, release } = stallCaptionSaves(1);

    await replaceCaption(inspector, user, "Failed caption");
    await user.click(within(inspector).getByRole("button", { name: "Close" }));
    const discard = await within(inspector).findByRole("button", { name: "Discard and continue" });
    expect(discard).toBeEnabled();

    await replaceCaption(inspector, user, "Caption being saved");
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(discard).toBeDisabled());
    await replaceCaption(inspector, user, "Newer pending caption");
    expect(discard).toBeDisabled();

    release();
    await waitFor(() => expect(discard).toBeEnabled());
    await user.click(discard);
    await waitFor(() =>
      expect(
        screen.queryByRole("complementary", { name: "Viewing sunset.png" }),
      ).not.toBeInTheDocument(),
    );
  });

  it.each(["back", "forward"] as const)(
    "lets browser %s wait for a slow caption save before changing folders",
    async (direction) => {
      const user = userEvent.setup();
      installMockBackend();
      await homeWithVacation(user, direction);
      const inspector = await openInspector(user);
      const { save, release } = stallCaptionSaves();

      await replaceCaption(inspector, user, "Caption saved before navigation");
      act(() => window.history[direction]());
      await waitFor(() => expect(save).toHaveBeenCalled());
      await waitFor(() => expect(inspector.closest("[inert]")).not.toBeNull());
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      await user.keyboard("{Escape}");
      await user.keyboard("{ArrowRight}");
      // Suspended, it is hidden from the accessibility tree but stays mounted on the same file.
      expect(inspector).toBeInTheDocument();
      expect(inspector).toHaveAttribute("aria-label", "Viewing sunset.png");
      expect(screen.queryByRole("button", { name: "View lake.png" })).not.toBeInTheDocument();

      release();
      await screen.findByRole("button", { name: "View lake.png" });
      expect(inspector).not.toBeInTheDocument();
      expect(currentPath()).toBe(VACATION_PATH);
      expect(save.mock.calls.at(-1)?.slice(0, 2)).toEqual([
        SUNSET_PATH,
        "Caption saved before navigation",
      ]);
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    },
  );

  it.each(["back", "forward"] as const)(
    "keeps a failed caption through browser %s and reload until it is discarded",
    async (direction) => {
      const user = userEvent.setup();
      installMockBackend();
      await homeWithVacation(user, direction);
      const inspector = await openInspector(user);
      vi.spyOn(captionsApi, "saveCaption").mockRejectedValue(new Error("Write failed"));

      const caption = await replaceCaption(inspector, user, "Unsaved caption draft");
      act(() => window.history[direction]());
      const confirmation = await screen.findByRole("alertdialog", { name: "Discard changes?" });
      await waitFor(() => expect(confirmation).toHaveFocus());
      await user.keyboard("{Escape}");
      await waitFor(() => expect(confirmation).not.toBeInTheDocument());
      await waitFor(() => expect(currentPath()).toBe(HOME_PATH));
      expect(caption).toHaveValue("Unsaved caption draft");
      expect(reloadIsGuarded()).toBe(true);

      act(() => window.history[direction]());
      const again = await screen.findByRole("alertdialog", { name: "Discard changes?" });
      await user.click(within(again).getByRole("button", { name: "Discard" }));
      await screen.findByRole("button", { name: "View lake.png" });
      expect(inspector).not.toBeInTheDocument();
      expect(currentPath()).toBe(VACATION_PATH);
    },
  );

  it("holds a card's Rename until the inspected file's failed caption is discarded", async () => {
    // The bar takes pointer events only while hovered.
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const { fetchMock } = installMockBackend();
    const backend = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input, init) => {
      if (String(input) === "/api/preferences/ui" && (init?.method ?? "GET") === "GET") {
        return Response.json(uiSettingsWithCardActions(["rename_file"]));
      }
      return backend(input, init);
    });
    renderApp();
    const inspector = await openInspector(user);
    vi.spyOn(captionsApi, "saveCaption").mockRejectedValue(new Error("Write failed"));

    await replaceCaption(inspector, user, "Unsaved caption for a lake");
    // Hover reveals the bar, and jsdom has no :hover; the bar's labels are there all the same.
    const toolbar = screen.getByLabelText("Actions for sunset.png");
    await user.click(within(toolbar).getByLabelText("Rename file"));

    expect(await within(inspector).findByRole("alert")).toHaveTextContent(
      "The caption could not be saved",
    );
    expect(screen.queryByRole("dialog", { name: "Rename file" })).not.toBeInTheDocument();
    await user.click(within(inspector).getByRole("button", { name: "Discard and continue" }));
    expect(await screen.findByRole("dialog", { name: "Rename file" })).toBeInTheDocument();
  });
});
