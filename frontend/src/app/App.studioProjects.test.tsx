import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import * as studioProjectsApi from "@/entities/project/api/studioProjects";
import * as videoProjectsApi from "@/entities/project/api/videoProjects";
import { ApiError } from "@/shared/api/http";
import type { StudioProjectDocument, StudioPrompt } from "@/shared/types";
import { HOME_PATH, job, VACATION_PATH } from "@/test/fixtures";
import { installMockBackend } from "@/test/mockBackend";
import { renderApp } from "@/test/renderApp";
import { makePreset, makePrompt, makeStory, makeTake } from "@/test/studio";

afterEach(() => vi.restoreAllMocks());

const at = () => ({
  pathname: window.location.pathname,
  path: new URLSearchParams(window.location.search).get("path"),
});
const projectName = () => screen.findByRole<HTMLInputElement>("textbox", { name: "Project name" });
const pathOf = (folder: string, name: string) => `${folder}\\${name}.studio-project.json`;

function storyIn(folder: string, name: string): StudioProjectDocument {
  return {
    path: pathOf(folder, name),
    folder,
    project: makeStory({ id: name, name, items: [makePrompt("p1", { text: "At dawn." })] }),
  };
}

async function openStory(user: ReturnType<typeof userEvent.setup>, name: string) {
  const section = await screen.findByRole("region", { name: "Studio projects" });
  await user.click(
    within(section).getByRole("button", { name: `Open the story ${name} in Studio` }),
  );
  return projectName();
}

describe("App Studio projects", () => {
  it("starts one from the sidebar with the folder's files, and lists it in the gallery", async () => {
    const user = userEvent.setup();
    const { savedStory } = installMockBackend({ comfyPresets: [makePreset()] });
    renderApp();

    await user.click(await screen.findByRole("button", { name: "Studio" }));
    const dialog = await screen.findByRole("dialog", { name: "New Studio project" });
    await within(dialog).findByRole("option", { name: "story_refs" });
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    await user.clear(name);
    await user.type(name, "Harbor nights");
    await user.click(within(dialog).getByRole("button", { name: "Create" }));

    expect(await projectName()).toHaveValue("Harbor nights");
    const path = pathOf(HOME_PATH, "Harbor nights");
    await waitFor(() => expect(at()).toEqual({ pathname: "/studio", path }));
    expect(savedStory(path)?.references.length).toBeGreaterThan(0);

    await user.click(screen.getByRole("button", { name: "Back to gallery" }));
    await waitFor(() => expect(at()).toEqual({ pathname: "/", path: HOME_PATH }));
    const section = await screen.findByRole("region", { name: "Studio projects" });
    expect(within(section).getByText("0 prompts")).toBeInTheDocument();
  });

  it("names what is missing when no preset takes a prompt", async () => {
    const user = userEvent.setup();
    installMockBackend({ comfyPresets: [makePreset({ accepts_prompt: false })] });
    renderApp();

    await user.click(await screen.findByRole("button", { name: "Studio" }));

    const dialog = await screen.findByRole("dialog", { name: "New Studio project" });
    expect(await within(dialog).findByText(/None of your presets takes a prompt/)).toBeVisible();
    expect(within(dialog).getByRole("button", { name: "Create" })).toBeDisabled();
  });

  it("opens a story from another folder there, as its gallery would", async () => {
    const user = userEvent.setup();
    installMockBackend({
      comfyPresets: [makePreset()],
      studioProjects: [storyIn(HOME_PATH, "Harbor"), storyIn(VACATION_PATH, "Summit")],
    });
    renderApp();
    expect(await openStory(user, "Harbor")).toHaveValue("Harbor");

    await user.click(screen.getByRole("button", { name: "Project" }));
    await user.click(screen.getByRole("menuitem", { name: "Open a project..." }));
    await user.click(await screen.findByRole("button", { name: "Open Summit" }));

    await waitFor(() =>
      expect(at()).toEqual({ pathname: "/studio", path: pathOf(VACATION_PATH, "Summit") }),
    );
    expect(await projectName()).toHaveValue("Summit");
    await user.click(screen.getByRole("button", { name: "Back to gallery" }));
    await waitFor(() => expect(at()).toEqual({ pathname: "/", path: VACATION_PATH }));
  });

  it("opens the story a finished render belongs to from Activity", async () => {
    const user = userEvent.setup();
    const path = pathOf(VACATION_PATH, "Summit");
    installMockBackend({
      comfyPresets: [makePreset()],
      studioProjects: [storyIn(VACATION_PATH, "Summit")],
      jobs: [
        job({
          job_type: "studio_render",
          status: "completed",
          folder: `${VACATION_PATH}\\Summit`,
          folder_name: "Summit",
          settings: { project_path: path, prompt_ids: ["p1", "p2"] },
        }),
      ],
    });
    renderApp();

    await user.click(await screen.findByRole("button", { name: /^Activity/ }));
    const card = await screen.findByRole("article", { name: "Render prompts job for Summit" });
    expect(within(card).queryByRole("button", { name: /again/ })).not.toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: "Open in Studio" }));

    expect(await projectName()).toHaveValue("Summit");
    expect(at()).toEqual({ pathname: "/studio", path });
  });

  it("opens the video project of a story's takes in the video editor, in its folder", async () => {
    const user = userEvent.setup();
    const story = storyIn(HOME_PATH, "Harbor");
    const [prompt] = story.project.items;
    installMockBackend({
      comfyPresets: [makePreset()],
      studioProjects: [story],
      studioTakes: { [story.path]: { takes: [makeTake(prompt as StudioPrompt, 1)] } },
    });
    const path = `${VACATION_PATH}\\Harbor-edit.video-project.json`;
    vi.spyOn(studioProjectsApi, "makeVideoProject").mockResolvedValue({ path, skipped: [] });
    vi.spyOn(videoProjectsApi, "openVideoProject").mockRejectedValue(new ApiError(404, "Gone"));
    renderApp();
    await openStory(user, "Harbor");

    await user.click(screen.getByRole("tab", { name: "Story" }));
    const make = screen.getByRole("button", { name: "Make a video project" });
    await waitFor(() => expect(make).toBeEnabled());
    await user.click(make);

    await waitFor(() => expect(at()).toEqual({ pathname: "/editor/project", path }));
    await user.click(await screen.findByRole("button", { name: "Back to gallery" }));
    await waitFor(() => expect(at()).toEqual({ pathname: "/", path: VACATION_PATH }));
  });

  it("does not flash the gallery before Studio loads when opened directly by address", async () => {
    const user = userEvent.setup();
    const story = storyIn(HOME_PATH, "Harbor");
    installMockBackend({ comfyPresets: [makePreset()], studioProjects: [story] });
    window.history.replaceState(null, "", `/studio?${new URLSearchParams({ path: story.path })}`);

    renderApp();

    // Even before the lazy Studio chunk or project request finishes, the gallery must stay hidden
    // and the Studio opening window must already cover the screen without fading in over it.
    expect(screen.queryByRole("complementary", { name: "Folder navigation" })).toBeNull();
    expect(document.querySelector(".app__body")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Studio" })).toBeInTheDocument();
    expect(document.querySelector(".project-opening--instant")).not.toBeNull();

    expect(await projectName()).toHaveValue("Harbor");
    expect(document.querySelector(".app__body")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Back to gallery" }));
    await waitFor(() => expect(at()).toEqual({ pathname: "/", path: HOME_PATH }));
    expect(await screen.findByRole("region", { name: "Media" })).toBeVisible();
  });

  it("asks before leaving a story that could not be saved", async () => {
    const user = userEvent.setup();
    installMockBackend({
      comfyPresets: [makePreset()],
      studioProjects: [storyIn(HOME_PATH, "Harbor")],
    });
    vi.spyOn(studioProjectsApi, "saveStudioProject").mockRejectedValue(
      new ApiError(503, "Save unavailable"),
    );
    renderApp();
    await openStory(user, "Harbor");

    await user.click(screen.getByRole("textbox", { name: "Title of prompt 1" }));
    await user.paste("First light");
    window.history.back();
    const question = await screen.findByRole("alertdialog", {
      name: "Your latest changes are not saved",
    });
    expect(question).toHaveTextContent("Save unavailable");
    await waitFor(() => expect(at().pathname).toBe("/studio"));
    await user.click(within(question).getByRole("button", { name: "Exit" }));

    await waitFor(() => expect(at()).toEqual({ pathname: "/", path: HOME_PATH }));
  });
});
