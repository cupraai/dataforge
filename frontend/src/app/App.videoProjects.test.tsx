import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { ApiError } from "@/shared/api/http";
import type { VideoProjectDocument, VideoProjectSummary } from "@/shared/types";
import * as videoProjectsApi from "@/entities/project/api/videoProjects";
import { AUTOSAVE_DELAY_MS } from "@/entities/project/useStoredProject";
import { installFakeEventSource } from "@/test/fakeEventSource";
import { HOME_PATH, VACATION_PATH } from "@/test/fixtures";
import { installMockBackend } from "@/test/mockBackend";
import { renderApp } from "@/test/renderApp";
import { advanceFakeClock } from "@/test/timers";

afterEach(() => vi.restoreAllMocks());

const DRAFT_PATH = `${HOME_PATH}\\clip-edit.video-project.json`;
const DRAFT_ADDRESS = `/editor/project?${new URLSearchParams({ path: DRAFT_PATH })}`;

const at = () => ({
  pathname: window.location.pathname,
  path: new URLSearchParams(window.location.search).get("path"),
});
const projectName = () => screen.queryByRole("textbox", { name: "Project name" });

const discardPrompt = () => screen.queryByRole("alertdialog", { name: "Discard changes?" });
/** Project settings' Width, found even while a navigation holds its dialog out of reach. */
const widthField = () => screen.queryByRole("textbox", { name: "Width", hidden: true });
const settingsDialog = () => widthField()?.closest("dialog") ?? null;

/** Each save waits for `release`, or rejects at once while `failing`. */
function holdProjectSaves() {
  const held: (() => void)[] = [];
  const saves = {
    failing: false,
    saved: null as VideoProjectDocument["project"] | null,
    save: vi
      .spyOn(videoProjectsApi, "saveVideoProject")
      .mockImplementation(async (_folder, _path, _base, project) => {
        if (saves.failing) throw new ApiError(503, "Save unavailable");
        await new Promise<void>((resolve) => held.push(resolve));
        saves.saved = { ...project, revision: project.revision + 1 };
        return { path: DRAFT_PATH, revision: project.revision + 1, updated_at: "" };
      }),
    release: () => {
      for (const resolve of held.splice(0)) resolve();
    },
  };
  return saves;
}

const discard = async (user: ReturnType<typeof userEvent.setup>) =>
  user.click(
    within(await screen.findByRole("alertdialog", { name: "Discard changes?" })).getByRole(
      "button",
      { name: "Discard" },
    ),
  );

async function openLakeTrip(user: ReturnType<typeof userEvent.setup>) {
  const section = await screen.findByRole("region", { name: "Video projects" });
  await user.click(
    within(section).getByRole("button", {
      name: "Open the video project Lake trip in the video editor",
    }),
  );
  const name = await screen.findByRole("textbox", { name: "Project name" });
  await waitFor(() => expect(at()).toEqual({ pathname: "/editor/project", path: DRAFT_PATH }));
  return name;
}

/** Puts 800 in Project settings' Width without applying it. */
async function editWidth(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: /^Project settings:/ }));
  const dialog = await screen.findByRole("dialog", { name: "Project settings" });
  const width = within(dialog).getByRole("textbox", { name: "Width" });
  await user.clear(width);
  await user.paste("800");
  return width;
}

/** Renames the project so a save starts, then leaves a Width draft in Project settings. */
async function renameThenEditWidth(
  user: ReturnType<typeof userEvent.setup>,
  save: ReturnType<typeof holdProjectSaves>["save"],
) {
  const name = await openLakeTrip(user);
  await user.clear(name);
  await user.paste("Lake trip 2");
  // Leaving the field commits the name; the autosave then starts without the real wait.
  await advanceFakeClock(AUTOSAVE_DELAY_MS, () => name.blur());
  expect(save).toHaveBeenCalled();
  return editWidth(user);
}

const summary: VideoProjectSummary = {
  path: DRAFT_PATH,
  name: "Lake trip",
  updated_at: "2026-10-12T10:00:00Z",
  duration: 12,
  frame_rate: 24,
  clip_count: 3,
  initial_source_name: "clip.mp4",
  thumbnail_path: null,
};

function draft(): VideoProjectDocument {
  return {
    path: DRAFT_PATH,
    folder: HOME_PATH,
    sources: [],
    project: {
      format_version: 1,
      id: "p",
      name: "Lake trip",
      revision: 4,
      created_at: "",
      updated_at: "",
      width: 640,
      height: 360,
      frame_rate: 30,
      background: "#000000",
      sources: [],
      tracks: [
        {
          id: "v1",
          kind: "video",
          name: "V1",
          locked: false,
          hidden: false,
          muted: false,
          solo: false,
          gain: 1,
          speech: false,
          sync_lock: true,
          collapsed: false,
        },
      ],
      clips: [],
      transitions: [],
      mix: { master_gain: 1, duck_gain: 0.25 },
      markers: [],
      export: {
        filename: "",
        size: "source",
        orientation: null,
        quality: "standard",
        copy_caption: false,
        audio_level: "limit",
      },
    },
  };
}

describe("App video projects", () => {
  it("lists the folder's drafts and opens one in the editor", async () => {
    const user = userEvent.setup();
    const { requestsTo } = installMockBackend({ videoProjects: { [HOME_PATH]: [summary] } });
    const open = vi.spyOn(videoProjectsApi, "openVideoProject").mockResolvedValue(draft());
    renderApp();

    const section = await screen.findByRole("region", { name: "Video projects" });
    const listUrl = `/api/video-projects?${new URLSearchParams({ folder: HOME_PATH })}`;
    const reads = requestsTo(listUrl).length;
    await user.click(
      within(section).getByRole("button", {
        name: "Open the video project Lake trip in the video editor",
      }),
    );

    expect(await screen.findByRole("textbox", { name: "Project name" })).toHaveValue("Lake trip");
    expect(open).toHaveBeenCalledWith(DRAFT_PATH);

    await user.click(screen.getByRole("button", { name: "Back to gallery" }));
    await waitFor(() => expect(requestsTo(listUrl).length).toBeGreaterThan(reads));
    expect(screen.queryByRole("textbox", { name: "Project name" })).not.toBeInTheDocument();
  });

  it("opens a draft from another folder there, as its gallery would", async () => {
    const user = userEvent.setup();
    const tripPath = `${VACATION_PATH}\\lake-edit.video-project.json`;
    const trip = { ...summary, path: tripPath, name: "Mountain trip" };
    installMockBackend({ videoProjects: { [HOME_PATH]: [summary], [VACATION_PATH]: [trip] } });
    vi.spyOn(videoProjectsApi, "openVideoProject").mockImplementation(async (path) => {
      const document = draft();
      if (path !== tripPath) return document;
      return {
        ...document,
        path: tripPath,
        folder: VACATION_PATH,
        project: { ...document.project, id: "q", name: "Mountain trip" },
      };
    });
    renderApp();
    const section = await screen.findByRole("region", { name: "Video projects" });
    await user.click(
      within(section).getByRole("button", {
        name: "Open the video project Lake trip in the video editor",
      }),
    );
    expect(await screen.findByRole("textbox", { name: "Project name" })).toHaveValue("Lake trip");

    await user.click(screen.getByRole("button", { name: "Project" }));
    await user.click(screen.getByRole("menuitem", { name: "Open a project..." }));
    let editorLeft = false;
    const watch = new MutationObserver(() => {
      if (!document.querySelector(".video-editor")) editorLeft = true;
    });
    watch.observe(document.body, { childList: true, subtree: true });
    await user.click(await screen.findByRole("button", { name: "Open Mountain trip" }));

    await waitFor(() => expect(projectName()).toHaveValue("Mountain trip"));
    await waitFor(() => expect(at()).toEqual({ pathname: "/editor/project", path: tripPath }));
    watch.disconnect();
    // The session stays mounted: the gallery never shows, and Media follows to the other folder.
    expect(editorLeft).toBe(false);
    const media = screen.getByRole("complementary", { name: "Media" });
    expect(await within(media).findByRole("button", { name: "lake.png" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Back to gallery" }));
    await waitFor(() => expect(projectName()).not.toBeInTheDocument());
    expect(at()).toEqual({ pathname: "/", path: VACATION_PATH });
    act(() => window.history.back());
    await waitFor(() => expect(at()).toEqual({ pathname: "/", path: HOME_PATH }));
    expect(await screen.findByRole("region", { name: "Video projects" })).toBeInTheDocument();
  });

  it("opens an empty project in the open folder from the sidebar", async () => {
    const user = userEvent.setup();
    installMockBackend();
    const empty = { ...draft(), path: null };
    empty.project = { ...empty.project, name: "Untitled project", revision: 0 };
    const start = vi.spyOn(videoProjectsApi, "newVideoProject").mockResolvedValue(empty);
    renderApp();

    const sidebar = await screen.findByRole("complementary", { name: "Folder navigation" });
    expect(within(sidebar).getByRole("button", { name: "Hide sidebar" })).toBeInTheDocument();
    await user.click(within(sidebar).getByRole("button", { name: "Video editor" }));

    expect(await screen.findByRole("textbox", { name: "Project name" })).toHaveValue(
      "Untitled project",
    );
    expect(start).toHaveBeenCalledWith(HOME_PATH);
  });

  it("gives the editor its own history entry: Back returns to the gallery, Forward reopens it", async () => {
    const user = userEvent.setup();
    installMockBackend({ videoProjects: { [HOME_PATH]: [summary] } });
    const open = vi.spyOn(videoProjectsApi, "openVideoProject").mockResolvedValue(draft());
    renderApp();
    const section = await screen.findByRole("region", { name: "Video projects" });
    await waitFor(() => expect(at()).toEqual({ pathname: "/", path: HOME_PATH }));

    await user.click(
      within(section).getByRole("button", {
        name: "Open the video project Lake trip in the video editor",
      }),
    );
    expect(await screen.findByRole("textbox", { name: "Project name" })).toHaveValue("Lake trip");
    await waitFor(() => expect(at()).toEqual({ pathname: "/editor/project", path: DRAFT_PATH }));

    act(() => window.history.back());
    await waitFor(() => expect(projectName()).not.toBeInTheDocument());
    expect(at()).toEqual({ pathname: "/", path: HOME_PATH });
    expect(screen.getByRole("region", { name: "Video projects" })).toBeInTheDocument();

    const opens = open.mock.calls.length;
    act(() => window.history.forward());
    expect(await screen.findByRole("textbox", { name: "Project name" })).toHaveValue("Lake trip");
    expect(open.mock.calls.length).toBeGreaterThan(opens);
  });

  it("opens the editor from its address without flashing the gallery, and leaving shows its folder", async () => {
    const user = userEvent.setup();
    installMockBackend();
    vi.spyOn(videoProjectsApi, "openVideoProject").mockResolvedValue(draft());
    window.history.replaceState(null, "", DRAFT_ADDRESS);
    const entries = window.history.length;
    renderApp();

    expect(screen.queryByRole("complementary", { name: "Folder navigation" })).toBeNull();
    expect(document.querySelector(".app__body")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Video editor" })).toBeInTheDocument();
    expect(document.querySelector(".project-opening--instant")).not.toBeNull();

    expect(await screen.findByRole("textbox", { name: "Project name" })).toHaveValue("Lake trip");
    expect(document.querySelector(".app__body")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Back to gallery" }));

    await waitFor(() => expect(projectName()).not.toBeInTheDocument());
    await waitFor(() => expect(at()).toEqual({ pathname: "/", path: HOME_PATH }));
    expect(await screen.findByRole("region", { name: "Media" })).toBeVisible();
    // Nothing was under the editor's entry, so it became the gallery's rather than leaving the app.
    expect(window.history.length).toBe(entries);
  });

  it("saves before Back leaves, and stays to ask when the save fails", async () => {
    const user = userEvent.setup();
    installMockBackend({ videoProjects: { [HOME_PATH]: [summary] } });
    vi.spyOn(videoProjectsApi, "openVideoProject").mockResolvedValue(draft());
    const save = vi
      .spyOn(videoProjectsApi, "saveVideoProject")
      .mockRejectedValue(new ApiError(500, "The disk is full"));
    renderApp();
    const section = await screen.findByRole("region", { name: "Video projects" });
    await user.click(
      within(section).getByRole("button", {
        name: "Open the video project Lake trip in the video editor",
      }),
    );
    const name = await screen.findByRole("textbox", { name: "Project name" });
    await user.clear(name);
    await user.type(name, "Lake trip 2{Enter}");

    act(() => window.history.back());

    expect(
      await screen.findByRole("alertdialog", { name: "Your latest changes are not saved" }),
    ).toBeInTheDocument();
    expect(save).toHaveBeenCalled();
    await waitFor(() => expect(at()).toEqual({ pathname: "/editor/project", path: DRAFT_PATH }));
    // The dialog hides the editor from the accessibility tree; its edit is still there.
    expect(screen.getByRole("textbox", { name: "Project name", hidden: true })).toHaveValue(
      "Lake trip 2",
    );

    await user.click(screen.getByRole("button", { name: "Exit" }));
    await waitFor(() => expect(projectName()).not.toBeInTheDocument());
    expect(at()).toEqual({ pathname: "/", path: HOME_PATH });
  });

  it("moves a new project's address to its draft once saved, without reopening it", async () => {
    const user = userEvent.setup();
    installMockBackend();
    const empty = { ...draft(), path: null };
    empty.project = { ...empty.project, name: "Untitled project", revision: 0 };
    vi.spyOn(videoProjectsApi, "newVideoProject").mockResolvedValue(empty);
    const open = vi.spyOn(videoProjectsApi, "openVideoProject");
    vi.spyOn(videoProjectsApi, "saveVideoProject").mockResolvedValue({
      path: DRAFT_PATH,
      revision: 1,
      updated_at: "",
    });
    renderApp();
    const sidebar = await screen.findByRole("complementary", { name: "Folder navigation" });
    await user.click(within(sidebar).getByRole("button", { name: "Video editor" }));
    const name = await screen.findByRole("textbox", { name: "Project name" });
    await waitFor(() => expect(at()).toEqual({ pathname: "/editor/new", path: HOME_PATH }));

    await user.clear(name);
    await user.type(name, "Beach{Enter}");

    await waitFor(() => expect(at()).toEqual({ pathname: "/editor/project", path: DRAFT_PATH }), {
      timeout: 3000,
    });
    expect(projectName()).toHaveValue("Beach");
    expect(open).not.toHaveBeenCalled();
  });

  it("closes an untouched empty project on Back", async () => {
    const user = userEvent.setup();
    installMockBackend();
    const empty = { ...draft(), path: null };
    empty.project = { ...empty.project, name: "Untitled project", revision: 0 };
    vi.spyOn(videoProjectsApi, "newVideoProject").mockResolvedValue(empty);
    renderApp();
    const sidebar = await screen.findByRole("complementary", { name: "Folder navigation" });
    await waitFor(() => expect(at()).toEqual({ pathname: "/", path: HOME_PATH }));
    await user.click(within(sidebar).getByRole("button", { name: "Video editor" }));
    await screen.findByRole("textbox", { name: "Project name" });
    await waitFor(() => expect(at()).toEqual({ pathname: "/editor/new", path: HOME_PATH }));

    act(() => window.history.back());

    await waitFor(() => expect(at()).toEqual({ pathname: "/", path: HOME_PATH }));
    await waitFor(() => expect(document.querySelector(".video-editor")).toBeNull());
    expect(await screen.findByRole("region", { name: "Media" })).toBeVisible();
  });

  it("asks before Back drops nested project settings, and Escape keeps them", async () => {
    const user = userEvent.setup();
    installMockBackend({ videoProjects: { [HOME_PATH]: [summary] } });
    vi.spyOn(videoProjectsApi, "openVideoProject").mockResolvedValue(draft());
    renderApp();
    await openLakeTrip(user);
    const width = await editWidth(user);

    act(() => window.history.back());
    expect(await screen.findByRole("alertdialog", { name: "Discard changes?" })).toBeVisible();
    await user.keyboard("{Escape}");

    await waitFor(() => expect(discardPrompt()).not.toBeInTheDocument());
    expect(width).toHaveValue("800");
    await waitFor(() => expect(width).toHaveFocus());
    expect(at()).toEqual({ pathname: "/editor/project", path: DRAFT_PATH });

    act(() => window.history.back());
    await discard(user);
    await waitFor(() => expect(projectName()).not.toBeInTheDocument());
    expect(settingsDialog()).not.toBeInTheDocument();
    expect(at()).toEqual({ pathname: "/", path: HOME_PATH });
  });

  it("keeps nested settings inert after a discard until the slow save lets the editor go", async () => {
    const user = userEvent.setup();
    installMockBackend({ videoProjects: { [HOME_PATH]: [summary] } });
    vi.spyOn(videoProjectsApi, "openVideoProject").mockResolvedValue(draft());
    const saves = holdProjectSaves();
    renderApp();
    await renameThenEditWidth(user, saves.save);

    act(() => window.history.back());
    await discard(user);
    await waitFor(() => expect(discardPrompt()).not.toBeInTheDocument());
    // The save still writes: the settings stay on screen but out of reach.
    expect(screen.queryByRole("dialog", { name: "Project settings" })).not.toBeInTheDocument();
    expect(settingsDialog()).toHaveAttribute("inert");
    await user.keyboard("{Escape}");
    await user.keyboard("{Enter}");
    expect(discardPrompt()).not.toBeInTheDocument();
    expect(settingsDialog()).toBeInTheDocument();
    expect(widthField()).toHaveValue("800");
    expect(projectName()).toBeNull();
    expect(screen.getByRole("textbox", { name: "Project name", hidden: true })).toBeInTheDocument();

    saves.release();
    await waitFor(() => expect(at()).toEqual({ pathname: "/", path: HOME_PATH }));
    await waitFor(() =>
      expect(screen.queryByRole("textbox", { name: "Project name", hidden: true })).toBeNull(),
    );
    expect(settingsDialog()).not.toBeInTheDocument();
    expect(await screen.findByRole("region", { name: "Media" })).toBeVisible();
  });

  it("cancelling a slow retry keeps newer nested settings and the editor", async () => {
    const user = userEvent.setup();
    installMockBackend({ videoProjects: { [HOME_PATH]: [summary] } });
    vi.spyOn(videoProjectsApi, "openVideoProject").mockResolvedValue(draft());
    const saves = holdProjectSaves();
    saves.failing = true;
    renderApp();
    await renameThenEditWidth(user, saves.save);
    expect(screen.getByText("Not saved")).toBeInTheDocument();

    act(() => window.history.back());
    await discard(user);
    const failure = await screen.findByRole("alertdialog", {
      name: "Your latest changes are not saved",
    });
    saves.failing = false;
    const calls = saves.save.mock.calls.length;
    await user.click(within(failure).getByRole("button", { name: "Retry save" }));
    await waitFor(() => expect(saves.save.mock.calls.length).toBeGreaterThan(calls));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(failure).not.toBeInTheDocument());
    const width = screen.getByRole("textbox", { name: "Width" });
    await user.clear(width);
    await user.paste("900");

    saves.release();
    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(width).toHaveValue("900");
    expect(discardPrompt()).not.toBeInTheDocument();
    expect(at()).toEqual({ pathname: "/editor/project", path: DRAFT_PATH });
    await user.keyboard("{Escape}");
    expect(await screen.findByRole("alertdialog", { name: "Discard changes?" })).toBeVisible();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(discardPrompt()).not.toBeInTheDocument());
    expect(width).toHaveValue("900");
    expect(at()).toEqual({ pathname: "/editor/project", path: DRAFT_PATH });
  });

  it.each([1, 3])(
    "holds the pending Back and the nested settings through %i more Back presses",
    async (repeats) => {
      const user = userEvent.setup();
      installMockBackend({ videoProjects: { [HOME_PATH]: [summary] } });
      vi.spyOn(videoProjectsApi, "openVideoProject").mockResolvedValue(draft());
      const saves = holdProjectSaves();
      renderApp();
      // Each visit to Vacation and back leaves two entries behind the gallery for the presses.
      for (let step = 0; step < Math.ceil(repeats / 2); step++) {
        // The folder card, and the sidebar's recent entry once Vacation was visited.
        const [vacation] = await screen.findAllByRole("button", { name: "Vacation" });
        await user.click(vacation);
        await screen.findByRole("button", { name: "View lake.png" });
        await user.click(screen.getByRole("button", { name: "Photos" }));
      }
      await renameThenEditWidth(user, saves.save);

      act(() => window.history.back());
      await discard(user);
      act(() => {
        for (let step = 0; step < repeats; step++) window.history.back();
      });
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
      expect(settingsDialog()).toHaveAttribute("inert");
      await user.keyboard("{Escape}");

      saves.release();
      await waitFor(() => expect(projectName()).not.toBeInTheDocument());
      await waitFor(() => expect(at()).toEqual({ pathname: "/", path: HOME_PATH }));
      expect(settingsDialog()).toBeNull();
      expect(discardPrompt()).not.toBeInTheDocument();
    },
  );

  it("keeps the editor's Back and Forward entries when nested edits are kept past an autosave", async () => {
    const user = userEvent.setup();
    installMockBackend();
    const empty = { ...draft(), path: null };
    empty.project = { ...empty.project, name: "Untitled project", revision: 0 };
    vi.spyOn(videoProjectsApi, "newVideoProject").mockResolvedValue(empty);
    const saves = holdProjectSaves();
    const open = vi
      .spyOn(videoProjectsApi, "openVideoProject")
      .mockImplementation(async () => ({ ...draft(), project: saves.saved ?? draft().project }));
    renderApp();
    const sidebar = await screen.findByRole("complementary", { name: "Folder navigation" });
    await waitFor(() => expect(at()).toEqual({ pathname: "/", path: HOME_PATH }));
    await user.click(within(sidebar).getByRole("button", { name: "Video editor" }));
    const name = await screen.findByRole("textbox", { name: "Project name" });
    await waitFor(() => expect(at()).toEqual({ pathname: "/editor/new", path: HOME_PATH }));
    await user.clear(name);
    await user.paste("Beach");
    await advanceFakeClock(AUTOSAVE_DELAY_MS, () => name.blur());
    expect(saves.save).toHaveBeenCalled();
    await editWidth(user);

    act(() => window.history.back());
    const prompt = await screen.findByRole("alertdialog", { name: "Discard changes?" });
    saves.release();
    expect(await screen.findByText("Saved")).toBeInTheDocument();
    await user.click(within(prompt).getByRole("button", { name: "Keep editing" }));

    await waitFor(() => expect(discardPrompt()).not.toBeInTheDocument());
    expect(screen.getByRole("textbox", { name: "Width" })).toHaveValue("800");
    await waitFor(() => expect(at()).toEqual({ pathname: "/editor/project", path: DRAFT_PATH }));

    act(() => window.history.back());
    await discard(user);
    await waitFor(() => expect(projectName()).not.toBeInTheDocument());
    expect(at()).toEqual({ pathname: "/", path: HOME_PATH });

    act(() => window.history.forward());
    expect(await screen.findByRole("textbox", { name: "Project name" })).toHaveValue("Beach");
    expect(open).toHaveBeenCalledWith(DRAFT_PATH);
    expect(settingsDialog()).toBeNull();
  });

  it("gives a failed save on Back the keyboard, then returns the nested settings as they were", async () => {
    const user = userEvent.setup();
    installMockBackend({ videoProjects: { [HOME_PATH]: [summary] } });
    vi.spyOn(videoProjectsApi, "openVideoProject").mockResolvedValue(draft());
    const saves = holdProjectSaves();
    saves.failing = true;
    const { unmount } = renderApp();
    await renameThenEditWidth(user, saves.save);

    act(() => window.history.back());
    await discard(user);
    const failure = await screen.findByRole("alertdialog", {
      name: "Your latest changes are not saved",
    });
    expect(screen.queryByRole("textbox", { name: "Width" })).not.toBeInTheDocument();
    await waitFor(() => expect(failure).toContainElement(document.activeElement as HTMLElement));

    await user.keyboard("{Escape}");
    await waitFor(() => expect(failure).not.toBeInTheDocument());
    expect(discardPrompt()).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Width" })).toHaveValue("800");
    expect(at()).toEqual({ pathname: "/editor/project", path: DRAFT_PATH });

    // Unmounting saves what is still owed; that attempt must reach the mock, not the network.
    const attempts = saves.save.mock.calls.length;
    unmount();
    await waitFor(() => expect(saves.save.mock.calls.length).toBeGreaterThan(attempts));
  });

  it("shows Activity inside the editor, and the gallery's own again after it", async () => {
    const user = userEvent.setup();
    installMockBackend({ videoProjects: { [HOME_PATH]: [summary] } });
    vi.spyOn(videoProjectsApi, "openVideoProject").mockResolvedValue(draft());
    renderApp();
    await openLakeTrip(user);
    const editor = () => document.querySelector<HTMLElement>(".video-editor")!;

    await user.click(within(editor()).getByRole("button", { name: /^Activity/ }));
    const panel = within(editor()).getByRole("complementary", { name: "Activity" });
    expect(within(panel).getByRole("tab", { name: /^Jobs/ })).toBeInTheDocument();
    // The panel closes first; the editor stays open under it.
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("complementary", { name: "Activity" })).not.toBeInTheDocument(),
    );
    expect(projectName()).toBeInTheDocument();
  });

  it("saves and leaves the editor to open a finished export in the gallery", async () => {
    const user = userEvent.setup();
    const output = `${HOME_PATH}\\beach.png`;
    installMockBackend({ videoProjects: { [HOME_PATH]: [summary] } });
    vi.spyOn(videoProjectsApi, "openVideoProject").mockResolvedValue(draft());
    vi.spyOn(videoProjectsApi, "listVideoProjectExports").mockResolvedValue({
      exports: [
        {
          id: "export-1",
          folder: HOME_PATH,
          status: "completed",
          progress: 1,
          output_path: output,
          output_name: "beach.png",
          project_name: "Lake trip",
          project_path: DRAFT_PATH,
          started_at: "",
        },
      ],
    });
    const stream = installFakeEventSource();
    renderApp();
    await openLakeTrip(user);

    act(() =>
      stream.push({
        type: "notification",
        notification: {
          id: "n",
          message: "Exported beach.png",
          variant: "success",
          source: "job",
          job_id: "export-1",
          count: 1,
          created_at: "",
          read_at: null,
        },
      }),
    );
    await user.click(await screen.findByRole("button", { name: "Open in gallery" }));

    await waitFor(() => expect(projectName()).not.toBeInTheDocument());
    expect(at()).toEqual({ pathname: "/", path: HOME_PATH });
  });

  it("shows no section for a folder without drafts", async () => {
    installMockBackend();
    renderApp();

    await screen.findByRole("region", { name: "Media" });

    expect(screen.queryByRole("region", { name: "Video projects" })).not.toBeInTheDocument();
  });
});
